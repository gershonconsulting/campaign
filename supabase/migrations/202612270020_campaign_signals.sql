-- Signals: what makes a lead worth contacting now. Each workspace chooses its own (Signals menu).
-- Some are read from Sales Navigator by campaign-signals, on the member's own lead lists;
-- the others are marked by hand. A person with signals is contacted first among people with
-- the same Radar grade. Signals never change Fit, Interest, a campaign or a message.
-- Additive, except one edit to the planner's order (last block).
create table campaign_engine.signal_choices (
  workspace_id uuid primary key references public.campaign_workspaces(id) on delete cascade,
  -- {"new_job":{"weight":3},"own:ab12":{"weight":1,"name":"Uses HubSpot"}}
  choices jsonb not null check (jsonb_typeof(choices)='object'),
  updated_at timestamptz not null default now()
);
create table campaign_engine.lead_signals (
  workspace_id uuid not null references public.campaign_workspaces(id) on delete cascade,
  -- campaign_engine.person_keys(): the LinkedIn member, or the profile name.
  person text not null,
  signal text not null,
  by_hand boolean not null default false,
  list text not null default '',
  seen_at timestamptz not null default now(),
  primary key (workspace_id,person,signal)
);
create table campaign_engine.signal_checks (
  workspace_id uuid not null references public.campaign_workspaces(id) on delete cascade,
  signal text not null,
  list text not null,
  token uuid,
  claimed_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  next_offset int not null default 0,
  next_at timestamptz not null default now(),
  error text,
  primary key (workspace_id,signal,list)
);
alter table campaign_engine.signal_choices enable row level security;
alter table campaign_engine.lead_signals enable row level security;
alter table campaign_engine.signal_checks enable row level security;
revoke all on campaign_engine.signal_choices,campaign_engine.lead_signals,campaign_engine.signal_checks from public,anon,authenticated;
grant all on campaign_engine.signal_choices,campaign_engine.lead_signals,campaign_engine.signal_checks to service_role;

alter table campaign_engine.campaign_contacts add column signal_weight smallint not null default 0;

-- The signals campaign-signals reads. Keep in step with src/signals.ts (tests/signals.test.ts).
create function campaign_engine.read_signals() returns text[] language sql immutable set search_path=pg_catalog,pg_temp as $$
  select array['viewed_you','follows_you','new_job','promoted','past_colleague','posted'];
$$;
-- LinkedIn writes one member's id differently in Sales Navigator (ACwA…) and on the profile
-- (ACoA…); characters 5 to 12 are the member and are the same in both.
create function campaign_engine.member_key(p_id text) returns text language sql immutable set search_path=pg_catalog,pg_temp as $$
  select case when p_id ~ '^AC[a-zA-Z0-9]A[A-Za-z0-9_-]{8}' then substr(p_id,5,8) end;
$$;
create function campaign_engine.person_keys(x campaign_engine.campaign_contacts) returns text[]
language sql immutable set search_path=pg_catalog,campaign_engine,pg_temp as $$
  select array_remove(array[member_key(x.provider_id),member_key(x.radar_prospect_id),'in:'||lower(x.linkedin_public_id)],null);
$$;

-- What each contact shows: chosen signals only, strongest first.
create function campaign_engine.contact_signals(p_workspace uuid) returns table(contact_id uuid,signal text,by_hand boolean,weight int)
language sql stable set search_path=pg_catalog,campaign_engine,pg_temp as $$
  with chosen as (select e.key signal,(e.value->>'weight')::int weight from signal_choices c,jsonb_each(c.choices) e where c.workspace_id=p_workspace),
  keys as (select x.id,k.person from campaign_contacts x cross join lateral unnest(person_keys(x)) k(person) where x.workspace_id=p_workspace),
  owner as (select radar_owner from public.campaign_members where workspace_id=p_workspace and radar_owner is not null order by role desc limit 1),
  found as (
    select k.id,l.signal,bool_or(l.by_hand) by_hand from lead_signals l join keys k on k.person=l.person
      where l.workspace_id=p_workspace group by 1,2
    union all
    -- Radar already knows who shares a connection with the member; LinkedIn is not asked.
    select x.id,'shared_connection',false from campaign_contacts x join public.targets t
      on t.owner_key=(select radar_owner from owner) and t.lead_id=x.radar_prospect_id and t.connection in ('2','2nd')
      where x.workspace_id=p_workspace and exists(select 1 from chosen where signal='shared_connection')
  )
  select f.id,f.signal,bool_or(f.by_hand),c.weight from found f join chosen c on c.signal=f.signal group by f.id,f.signal,c.weight;
$$;
create function campaign_engine.refresh_signals(p_workspace uuid) returns void
language sql set search_path=pg_catalog,campaign_engine,pg_temp as $$
  with w as (select contact_id,least(sum(weight),999)::smallint total from contact_signals(p_workspace) group by 1)
  update campaign_contacts x set signal_weight=coalesce(w.total,0)
    from campaign_contacts y left join w on w.contact_id=y.id
    where x.id=y.id and y.workspace_id=p_workspace and x.signal_weight<>coalesce(w.total,0);
$$;

-- The Sales Navigator lead lists of a workspace: the two Radar fills, and those added to a campaign.
create function campaign_engine.signal_lists(p_workspace uuid) returns setof text
language sql stable set search_path=pg_catalog,pg_temp as $$
  select distinct substring(u from '/sales/lists/people/([0-9]+)') from (
    select c.value u from public.config c join public.campaign_members m on m.radar_owner=c.owner_key
      where m.workspace_id=p_workspace and c.key in ('salesnav_list_url','salesnav_bridges_list_url')
    union all
    select config->>'url' from public.campaign_list_sources where workspace_id=p_workspace and kind='sales_navigator') x
  where u ~ '/sales/lists/people/[0-9]+';
$$;

create function public.campaign_signals() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=my_workspace(); begin
  return jsonb_build_object(
    'choices',coalesce((select choices from signal_choices where workspace_id=ws),'{}'::jsonb),
    'lists',(select count(*) from signal_lists(ws)),
    'counts',coalesce((select jsonb_object_agg(signal,n) from (select s.signal,count(distinct lower(x.linkedin_public_id)) n
      from contact_signals(ws) s join campaign_contacts x on x.id=s.contact_id where x.state<>'removed' group by 1) c),'{}'::jsonb),
    'checks',coalesce((select jsonb_object_agg(signal,to_jsonb(c)-'signal') from (select signal,max(finished_at) at,
      bool_or(finished_at is null or next_offset>0) reading,max(error) error from signal_checks
      where workspace_id=ws and list in (select signal_lists(ws)) group by 1) c),'{}'::jsonb));
end $$;

create function public.campaign_signals_save(p_choices jsonb) returns void
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=my_workspace(); begin
  if not exists(select 1 from public.campaign_members where user_id=auth.uid() and workspace_id=ws and role in ('owner','admin')) then
    raise exception 'Workspace operator access required.' using errcode='42501'; end if;
  if jsonb_typeof(p_choices) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_choices))>60
    or exists(select 1 from jsonb_each(p_choices) e where e.key !~ '^(own:)?[a-z0-9_-]{1,40}$'
      or coalesce(e.value->>'weight','') not in ('1','3')
      or e.key like 'own:%' and length(btrim(coalesce(e.value->>'name',''))) not between 1 and 80) then
    raise exception 'Invalid signals.'; end if;
  insert into signal_choices(workspace_id,choices) values(ws,p_choices)
    on conflict (workspace_id) do update set choices=excluded.choices,updated_at=now();
  perform refresh_signals(ws);
end $$;

-- People with a signal, strongest first. A search also finds people without one, to mark them.
create function public.campaign_signal_leads(p_signal text default '',p_search text default '',p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=my_workspace(); q text:=lower(btrim(coalesce(p_search,''))); begin
  return (with s as (select contact_id,jsonb_agg(jsonb_build_object('id',signal,'by_hand',by_hand) order by weight desc,signal) signals,
      array_agg(signal) ids from contact_signals(ws) group by 1),
    f as (select distinct on (lower(x.linkedin_public_id)) x.*,c.name campaign,s.signals from campaign_contacts x
      join campaigns c on c.id=x.campaign_id left join s on s.contact_id=x.id
      where x.workspace_id=ws and x.state<>'removed' and not c.hidden
        and (q<>'' or s.signals is not null) and (coalesce(p_signal,'')='' or p_signal=any(s.ids))
        and (q='' or strpos(lower(x.first_name||' '||x.last_name||' '||x.company),q)>0)
      order by lower(x.linkedin_public_id),x.created_at desc)
    select jsonb_build_object('total',(select count(*) from f),'rows',coalesce((select jsonb_agg(to_jsonb(r)) from (
      select id,btrim(first_name||' '||last_name) name,company,title,state,linkedin_public_id slug,campaign,
        coalesce(signals,'[]'::jsonb) signals from f
      order by signal_weight desc,priority,first_name,id limit 50 offset greatest(p_offset,0)) r),'[]'::jsonb)));
end $$;

create function public.campaign_signal_mark(p_contact uuid,p_signal text,p_on boolean) returns void
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=my_workspace(); x campaign_contacts; begin
  select * into x from campaign_contacts where id=p_contact and workspace_id=ws;
  if x.id is null then raise exception 'Unknown person' using errcode='42501'; end if;
  if not exists(select 1 from signal_choices where workspace_id=ws and choices ? p_signal) then raise exception 'Unknown signal'; end if;
  if p_on then
    insert into lead_signals(workspace_id,person,signal,by_hand) values(ws,'in:'||lower(x.linkedin_public_id),p_signal,true)
      on conflict (workspace_id,person,signal) do update set by_hand=true,seen_at=now();
  else
    delete from lead_signals where workspace_id=ws and signal=p_signal and by_hand and person='in:'||lower(x.linkedin_public_id);
  end if;
  perform refresh_signals(ws);
end $$;

-- One page to read, for one signal on one list: a check under way first, then the quick ones.
create function public.campaign_signal_next(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare w record; n record; begin
  perform pg_advisory_xact_lock(hashtext('campaign_signal_next'));
  for w in select workspace_id from signal_choices loop
    insert into signal_checks(workspace_id,signal,list,next_at) select w.workspace_id,s,l,p_now
      from unnest(read_signals()) s cross join signal_lists(w.workspace_id) l
      where exists(select 1 from signal_choices c where c.workspace_id=w.workspace_id and c.choices ? s) on conflict do nothing;
    perform refresh_signals(w.workspace_id); -- people added since the last run
  end loop;
  select k.*,s.unipile_account_id account into n from signal_checks k
    join signal_choices c on c.workspace_id=k.workspace_id and c.choices ? k.signal
    join lateral (select unipile_account_id from sender_accounts x where x.workspace_id=k.workspace_id
      and x.execution_mode='live' and x.status='active' order by x.id limit 1) s on true
    where k.next_at<=p_now and (k.token is null or k.claimed_at<p_now-interval '10 minutes')
      and k.list in (select signal_lists(k.workspace_id))
      -- Radar's own pause after a LinkedIn warning counts here too.
      and not exists(select 1 from public.config p join public.campaign_members m on m.radar_owner=p.owner_key
        where m.workspace_id=k.workspace_id and p.key='limits_pause_until' and p.value>to_char(p_now at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS'))
    order by (k.next_offset>0) desc,k.finished_at nulls first,array_position(read_signals(),k.signal),k.list limit 1;
  if n.signal is null then return null; end if;
  update signal_checks set token=gen_random_uuid(),claimed_at=p_now,started_at=case when next_offset=0 then p_now else started_at end
    where workspace_id=n.workspace_id and signal=n.signal and list=n.list returning token into n.token;
  return jsonb_build_object('token',n.token,'account',n.account,'signal',n.signal,'list',n.list,'offset',n.next_offset);
end $$;
create function public.campaign_signal_found(p_token uuid,p_people text[],p_next int,p_more boolean) returns int
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare k signal_checks; n int; begin
  select * into k from signal_checks where token=p_token for update;
  if k.signal is null then return 0; end if;
  -- Only people already in a campaign of this workspace are kept.
  insert into lead_signals(workspace_id,person,signal,list) select distinct k.workspace_id,p,k.signal,k.list from unnest(p_people) p
    where exists(select 1 from campaign_contacts x where x.workspace_id=k.workspace_id and p=any(person_keys(x)))
    on conflict (workspace_id,person,signal) do update set seen_at=now(),list=excluded.list;
  get diagnostics n=row_count;
  if not p_more then
    delete from lead_signals where workspace_id=k.workspace_id and signal=k.signal and list=k.list and not by_hand and seen_at<k.started_at;
  end if;
  update signal_checks set token=null,claimed_at=null,error=null,next_offset=case when p_more then p_next else 0 end,
    finished_at=case when p_more then finished_at else now() end,next_at=case when p_more then now() else now()+interval '7 days' end
    where token=p_token;
  perform refresh_signals(k.workspace_id);
  return n;
end $$;
create function public.campaign_signal_failed(p_token uuid,p_error text,p_seconds int) returns void
language sql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
  update signal_checks set token=null,claimed_at=null,error=left(p_error,240),next_at=now()+make_interval(secs=>greatest(p_seconds,60)) where token=p_token;
$$;

-- Same grade: the person with the strongest signals goes first.
do $$ declare src text; a text; begin
  a:='case when x.state=''queued'' then x.priority end,x.next_action_at';
  src:=pg_get_functiondef('campaign_engine.plan_m2(timestamptz,int)'::regprocedure);
  if length(src)-length(replace(src,a,''))<>length(a) then raise exception 'Engine planner changed; review this migration'; end if;
  execute replace(src,a,'case when x.state=''queued'' then x.priority end,case when x.state=''queued'' then -x.signal_weight end,x.next_action_at');
end $$;

revoke all on all functions in schema campaign_engine from public,anon,authenticated;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
    and p.proname in ('campaign_signal_next','campaign_signal_found','campaign_signal_failed') loop
    execute format('revoke all on function %s from public,anon,authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
    and p.proname in ('campaign_signals','campaign_signals_save','campaign_signal_leads','campaign_signal_mark') loop
    execute format('revoke all on function %s from public,anon',f);
    execute format('grant execute on function %s to authenticated,service_role',f);
  end loop;
end $$;
