-- Every reply gets two ratings, as in Pulse: Fit and Interest, High / Medium / Low.
--   Interest: Pulse's rules applied to what the person wrote (_shared/rating.ts).
--   Fit:      Pulse has no automatic Fit, so it comes from the workspace's own Radar
--             profile rules: grade A = High, B = Medium, C and D = Low.
-- What people write is still never stored: a reason is one word from a fixed list.
-- Needs 202612250010_campaign_team.sql (followup_workspace, history_replies.chat_id).
create table campaign_engine.reply_ratings (
  workspace_id uuid not null references public.campaign_workspaces(id) on delete cascade,
  source text not null check (source in ('campaign','botdog')),
  reply_id text not null,
  interest text check (interest in ('High','Medium','Low')),
  reason text check (reason in ('interested','replied','declined','later','away','selling','greeting','unreadable')),
  rated_at timestamptz,
  checked_at timestamptz,
  -- Set by hand; as in Pulse, a rating by hand always wins and is kept.
  manual_fit text check (manual_fit in ('High','Medium','Low')),
  manual_interest text check (manual_interest in ('High','Medium','Low')),
  primary key (workspace_id,source,reply_id)
);
alter table campaign_engine.reply_ratings enable row level security;
revoke all on campaign_engine.reply_ratings from public,anon,authenticated;
grant all on campaign_engine.reply_ratings to service_role;

-- Same points as Radar's radar_icp_score_row(), for people Radar has not graded:
-- the job title counts, the country is unknown.
create function campaign_engine.title_fit(p_owner text,p_title text) returns text
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select case when s>=80 then 'High' when s>=60 then 'Medium' else 'Low' end from (
    select case when p_title ~* r.role_regex then 60 else 10 end+10
      +case when r.senior_regex is not null and p_title ~* r.senior_regex then 15 else 0 end
      -case when r.bad_regex is not null and p_title ~* r.bad_regex then 40 else 0 end s
    from public.icp_rules r where r.owner_key=p_owner and btrim(coalesce(p_title,''))<>''
      and p_title !~* '(to selection|zur Auswahl|recent posts?|^\d+ )') x;
$$;

-- The next person to rate: replied in the last 30 days, never rated first, then once
-- a day for a newer answer. Taking a turn is recorded at once, so runs never overlap.
create function public.campaign_rating_next(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare n record; begin
  perform pg_advisory_xact_lock(hashtext('campaign_rating_next'));
  select p.*,s.unipile_account_id account into n from (
    select ct.workspace_id,'campaign' source,ct.id::text id,ct.chat_id chat,ct.linkedin_public_id slug,c.sender_account_id sender,
      max(m.sent_at) at,ct.followup_done_at done_at
      from inbox_messages m join campaign_contacts ct on ct.id=m.contact_id join campaigns c on c.id=ct.campaign_id
      where m.direction='in' group by ct.id,c.sender_account_id
    union all
    select h.workspace_id,'botdog',h.id,h.chat_id,h.linkedin_public_id,
      (select x.id from sender_accounts x where x.workspace_id=h.workspace_id and x.execution_mode='live' order by x.id limit 1),
      h.replied_at,h.followup_done_at from history_replies h
  ) p join sender_accounts s on s.id=p.sender and s.execution_mode='live' and s.status='active'
    left join reply_ratings r on r.workspace_id=p.workspace_id and r.source=p.source and r.reply_id=p.id
  where p.at>p_now-interval '30 days'
    and (r.checked_at is null or r.checked_at<p_now-interval '1 day' and coalesce(p.done_at<p.at,true))
  order by r.checked_at nulls first,p.at desc limit 1;
  if n.id is null then return null; end if;
  insert into reply_ratings(workspace_id,source,reply_id,checked_at) values(n.workspace_id,n.source,n.id,p_now)
    on conflict (workspace_id,source,reply_id) do update set checked_at=p_now;
  return jsonb_build_object('workspace',n.workspace_id,'source',n.source,'id',n.id,'account',n.account,'chat',n.chat,'slug',n.slug);
end $$;

create function public.campaign_rating_save(p_workspace uuid,p_source text,p_id text,p_interest text,p_reason text) returns void
language sql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
  update reply_ratings set interest=p_interest,reason=p_reason,rated_at=now()
    where workspace_id=p_workspace and source=p_source and reply_id=p_id;
$$;
create function public.campaign_rating_release(p_workspace uuid,p_source text,p_id text) returns void
language sql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
  update reply_ratings set checked_at=null where workspace_id=p_workspace and source=p_source and reply_id=p_id;
$$;

-- A member corrects a rating; null goes back to the automatic one.
create function public.campaign_reply_rate(p_source text,p_id text,p_kind text,p_value text) returns void
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=my_workspace(); begin
  if not exists(select 1 from campaign_contacts where p_source='campaign' and workspace_id=ws and id::text=p_id)
    and not exists(select 1 from history_replies where p_source='botdog' and workspace_id=ws and id=p_id) then
    raise exception 'Unknown person' using errcode='42501'; end if;
  if p_kind is null or p_kind not in ('fit','interest') then raise exception 'Unknown rating'; end if;
  insert into reply_ratings(workspace_id,source,reply_id) values(ws,p_source,p_id) on conflict do nothing;
  update reply_ratings set manual_fit=case when p_kind='fit' then p_value else manual_fit end,
    manual_interest=case when p_kind='interest' then p_value else manual_interest end
    where workspace_id=ws and source=p_source and reply_id=p_id;
end $$;

-- The same list as before, with the two ratings.
create or replace function public.campaign_followups() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=followup_workspace();
  owner text:=(select radar_owner from public.campaign_members where workspace_id=ws and radar_owner is not null order by role desc limit 1);
  may boolean:=exists(select 1 from public.campaign_members where user_id=auth.uid() and workspace_id=ws); begin
  return coalesce((with people as (
    select ct.id::text id,'campaign' source,btrim(ct.first_name||' '||ct.last_name) name,ct.company,ct.title,ct.linkedin_public_id slug,
      ct.chat_id thread,c.id campaign_id,c.name campaign,r.at,coalesce(ct.followup_done_at>=r.at,false) done
      from (select contact_id,max(sent_at) at from inbox_messages where workspace_id=ws and direction='in' group by 1) r
      join campaign_contacts ct on ct.id=r.contact_id join campaigns c on c.id=ct.campaign_id
    union all
    select r.id,'botdog',r.name,r.company,r.title,r.linkedin_public_id,null,h.id,h.name,r.replied_at,coalesce(r.followup_done_at>=r.replied_at,false)
      from history_replies r join history_campaigns h on h.workspace_id=r.workspace_id and h.id=r.campaign_id where r.workspace_id=ws
  ), graded as materialized (
    select distinct on (1) lower(substring(t.linkedin_url from '/in/([^/?#]+)')) slug,
      case t.grade when 'A' then 'High' when 'B' then 'Medium' else 'Low' end fit
      from public.targets t where t.owner_key=owner and t.grade in ('A','B','C','D') and t.linkedin_url like '%/in/%'
      order by 1,t.collected_date desc nulls last
  ), rated as (
    select p.*,coalesce(r.manual_interest,r.interest) interest,r.reason,
      coalesce(r.manual_fit,g.fit,title_fit(owner,p.title),
        -- Pulse: a refusal is a Low fit when nothing else is known.
        case when r.reason in ('declined','later','selling') then 'Low' end) fit,
      r.manual_fit is not null fit_by_hand,r.manual_interest is not null interest_by_hand,may can_rate
    from people p left join reply_ratings r on r.workspace_id=ws and r.source=p.source and r.reply_id=p.id
      left join graded g on g.slug=lower(p.slug)
  ) select jsonb_agg(to_jsonb(x) order by x.at desc) from rated x),'[]'::jsonb);
end $$;

revoke all on function campaign_engine.title_fit(text,text) from public,anon,authenticated;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
    and p.proname in ('campaign_rating_next','campaign_rating_save','campaign_rating_release') loop
    execute format('revoke all on function %s from public,anon,authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
end $$;
revoke all on function public.campaign_reply_rate(text,text,text,text) from public,anon;
grant execute on function public.campaign_reply_rate(text,text,text,text) to authenticated,service_role;
