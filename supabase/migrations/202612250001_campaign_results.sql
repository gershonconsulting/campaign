-- Results of every campaign (sending engine + earlier Botdog campaigns), the
-- list of people to follow up, and no conversation text anywhere: a follow-up
-- is a name and a link that opens the conversation on LinkedIn.
-- Independent of 202612240002_campaign_radar_feed.sql.

-- 1. Conversations are never collected ---------------------------------------
-- The words stay where they were written, on LinkedIn.
update campaign_engine.inbox_messages set text='' where text<>'';
alter table campaign_engine.inbox_messages add constraint inbox_no_text check (text='');
create or replace function public.campaign_engine_reply(p_contact uuid,p_chat text,p_message text,
  p_text text default null,p_at timestamptz default now()) returns boolean
language plpgsql security definer set search_path=pg_catalog,campaign_engine,public,pg_temp as $$
declare ct campaign_contacts; begin
  -- p_text is accepted from older callers and deliberately thrown away.
  select * into strict ct from campaign_contacts where id=p_contact;
  insert into inbox_messages(workspace_id,contact_id,chat_id,direction,text,sent_at,unipile_message_id)
    values(ct.workspace_id,ct.id,p_chat,'in','',p_at,p_message) on conflict (unipile_message_id) do nothing;
  return public.campaign_engine_event(p_contact,'replied','reply:'||p_message,'{}'::jsonb,now());
end $$;
-- Kept for builds that still call it; it no longer returns any words.
create or replace function public.campaign_engine_inbox() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid; begin
  select workspace_id into ws from public.campaign_members where user_id=auth.uid();
  if ws is null then raise exception 'No Campaign workspace membership.' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(r) from (select jsonb_build_object('id',m.id,'at',m.sent_at,'text','',
      'name',btrim(ct.first_name||' '||ct.last_name),'company',ct.company,'profile','https://www.linkedin.com/in/'||ct.linkedin_public_id,
      'campaign',c.name) r from inbox_messages m join campaign_contacts ct on ct.id=m.contact_id
      join campaigns c on c.id=ct.campaign_id where m.workspace_id=ws and m.direction='in' order by m.sent_at desc limit 200) x),'[]'::jsonb);
end $$;
alter table campaign_engine.campaign_contacts add column followup_done_at timestamptz;

-- 2. Earlier campaigns, read from Botdog --------------------------------------
create table campaign_engine.history_campaigns (
  workspace_id uuid not null references public.campaign_workspaces(id),
  id uuid not null,
  name text not null,
  status text not null check (status in ('draft','running','paused','completed','archived')),
  created_at timestamptz not null,
  stats jsonb not null default '{}' check (jsonb_typeof(stats)='object'),
  synced_at timestamptz,
  primary key (workspace_id,id)
);
create table campaign_engine.history_daily (
  workspace_id uuid not null,
  campaign_id uuid not null,
  day date not null,
  invites int not null default 0, accepted int not null default 0,
  messages int not null default 0, replies int not null default 0,
  primary key (workspace_id,campaign_id,day),
  foreign key (workspace_id,campaign_id) references campaign_engine.history_campaigns(workspace_id,id) on delete cascade
);
-- People who replied. No message text: there is no column for it.
create table campaign_engine.history_replies (
  workspace_id uuid not null,
  id text not null,
  campaign_id uuid not null,
  name text not null default '', company text not null default '', title text not null default '',
  linkedin_public_id text not null,
  replied_at timestamptz not null,
  followup_done_at timestamptz,
  primary key (workspace_id,id),
  foreign key (workspace_id,campaign_id) references campaign_engine.history_campaigns(workspace_id,id) on delete cascade
);
alter table campaign_engine.history_campaigns enable row level security;
alter table campaign_engine.history_daily enable row level security;
alter table campaign_engine.history_replies enable row level security;
revoke all on campaign_engine.history_campaigns,campaign_engine.history_daily,campaign_engine.history_replies
  from public,anon,authenticated;
grant all on campaign_engine.history_campaigns,campaign_engine.history_daily,campaign_engine.history_replies to service_role;

-- Workspaces whose member has a Botdog key saved in their own Radar account.
create function public.campaign_history_sources() returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('workspace',x.workspace_id,'key',x.value)),'[]'::jsonb) from (
    select distinct on (m.workspace_id) m.workspace_id,c.value from public.campaign_members m
      join public.config c on c.owner_key=m.radar_owner and c.key='botdog_api_key' and c.value<>''
      order by m.workspace_id,m.role desc) x;
$$;

-- Stores the campaign list and returns the few whose numbers are out of date:
-- running ones hourly, finished ones once a day.
create function public.campaign_history_list(p_workspace uuid,p_campaigns jsonb,p_limit int default 10) returns jsonb
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$ begin
  insert into history_campaigns(workspace_id,id,name,status,created_at)
    select p_workspace,(x->>'id')::uuid,x->>'name',x->>'status',(x->>'created_at')::timestamptz from jsonb_array_elements(p_campaigns) x
    on conflict (workspace_id,id) do update set name=excluded.name,status=excluded.status;
  return coalesce((select jsonb_agg(d) from (
    select id,to_char(greatest(created_at,coalesce(synced_at-interval '14 days','-infinity')),'YYYY-MM-DD') "from"
    from history_campaigns where workspace_id=p_workspace and (synced_at is null
      or synced_at<now()-case when status='running' then interval '1 hour' else interval '1 day' end)
    order by synced_at nulls first,created_at desc limit p_limit) d),'[]'::jsonb);
end $$;

create function public.campaign_history_save(p_workspace uuid,p_campaign uuid,p_stats jsonb,p_daily jsonb) returns void
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$ begin
  insert into history_daily(workspace_id,campaign_id,day,invites,accepted,messages,replies)
    select p_workspace,p_campaign,(x->>'date')::date,(x->>'invites')::int,(x->>'accepted')::int,(x->>'messages')::int,(x->>'replies')::int
    from jsonb_array_elements(p_daily) x
    on conflict (workspace_id,campaign_id,day) do update set invites=excluded.invites,accepted=excluded.accepted,
      messages=excluded.messages,replies=excluded.replies;
  update history_campaigns set stats=p_stats,synced_at=now() where workspace_id=p_workspace and id=p_campaign;
end $$;

create function public.campaign_history_replies(p_workspace uuid,p_people jsonb) returns int
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$ declare n int; begin
  insert into history_replies(workspace_id,id,campaign_id,name,company,title,linkedin_public_id,replied_at)
    select p_workspace,x->>'id',h.id,coalesce(x->>'name',''),coalesce(x->>'company',''),coalesce(x->>'title',''),x->>'slug',(x->>'at')::timestamptz
    from jsonb_array_elements(p_people) x join history_campaigns h on h.workspace_id=p_workspace and h.id=(x->>'campaign')::uuid
    on conflict (workspace_id,id) do update set name=excluded.name,company=excluded.company,title=excluded.title,replied_at=excluded.replied_at;
  get diagnostics n=row_count; return n;
end $$;

-- 3. What a signed-in member sees --------------------------------------------
create function campaign_engine.my_workspace() returns uuid
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$ declare ws uuid; begin
  select workspace_id into ws from public.campaign_members where user_id=auth.uid();
  if ws is null then raise exception 'No Campaign workspace membership.' using errcode='42501'; end if;
  return ws;
end $$;

create function public.campaign_results() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=my_workspace(); begin
  return (with sent as (
    select ct.campaign_id,i.type,coalesce(i.resolved_at,i.created_at) ts from dispatch_intents i
      join campaign_contacts ct on ct.id=i.contact_id where ct.workspace_id=ws and i.status='sent'
  ), rep as (
    select ct.campaign_id,ct.id,min(m.sent_at) ts from campaign_contacts ct join inbox_messages m on m.contact_id=ct.id and m.direction='in'
      where ct.workspace_id=ws group by 1,2
  ), ev as (
    select campaign_id,(ts at time zone 'America/New_York')::date d,(type='invite')::int i,0 a,(type<>'invite')::int m,0 r from sent
    union all select campaign_id,(connected_at at time zone 'America/New_York')::date,0,1,0,0 from campaign_contacts
      where workspace_id=ws and invite_sent_at is not null and connected_at>=invite_sent_at
    union all select campaign_id,(ts at time zone 'America/New_York')::date,0,0,0,1 from rep
  ), daily as (
    select campaign_id c,d,sum(i)::int i,sum(a)::int a,sum(m)::int m,sum(r)::int r from ev group by 1,2
    union all select campaign_id,day,invites,accepted,messages,replies from history_daily
      where workspace_id=ws and invites+accepted+messages+replies>0
  ), people as (
    select campaign_id,count(*) filter (where state<>'removed') contacts,
      count(*) filter (where state in ('looked_up','invite_sent','connected','messaging')) in_progress,
      count(*) filter (where state in ('failed','invite_expired')) failed,
      count(*) filter (where invite_sent_at is not null and connected_at>=invite_sent_at) accepted
      from campaign_contacts where workspace_id=ws group by 1
  ), totals as (
    select campaign_id,count(*) filter (where type='invite') invites,count(*) filter (where type<>'invite') messages,max(ts) last_at from sent group by 1
  ), rows as (
    select c.id,'campaign' source,c.name,c.status,c.app_campaign_id,c.started_at,(select label from sender_accounts s where s.id=c.sender_account_id) sender,
      coalesce(p.contacts,0) contacts,coalesce(p.in_progress,0) in_progress,coalesce(p.failed,0) failed,0 skipped,0 visits,
      coalesce(t.invites,0) invites,coalesce(p.accepted,0) accepted,coalesce(t.messages,0) messages,
      (select count(*) from rep where rep.campaign_id=c.id) replies,t.last_at,now() synced_at,
      (select count(*) from rep join campaign_contacts x on x.id=rep.id where rep.campaign_id=c.id and (x.followup_done_at is null or x.followup_done_at<rep.ts)) todo
      from campaigns c left join people p on p.campaign_id=c.id left join totals t on t.campaign_id=c.id where c.workspace_id=ws
    union all
    select h.id,'botdog',h.name,h.status,null,h.created_at,'Botdog',
      coalesce((h.stats->>'contacts')::int,0),coalesce((h.stats->>'in_progress')::int,0),0,coalesce((h.stats->>'skipped')::int,0),
      coalesce((h.stats->>'visits')::int,0),coalesce((h.stats->>'invites')::int,0),coalesce((h.stats->>'accepted')::int,0),
      coalesce((h.stats->>'messages')::int,0),coalesce((h.stats->>'replies')::int,0),
      (select max(day)::timestamptz from history_daily d where d.workspace_id=ws and d.campaign_id=h.id and d.invites+d.messages>0),h.synced_at,
      (select count(*) from history_replies r where r.workspace_id=ws and r.campaign_id=h.id and (r.followup_done_at is null or r.followup_done_at<r.replied_at))
      from history_campaigns h where h.workspace_id=ws
  )
  select jsonb_build_object('generated_at',now(),
    'campaigns',coalesce((select jsonb_agg(to_jsonb(z) order by z.last_at desc nulls last,z.started_at desc nulls last) from rows z),'[]'::jsonb),
    'daily',coalesce((select jsonb_agg(to_jsonb(z) order by z.d) from daily z),'[]'::jsonb)));
end $$;

-- People who replied, newest first. "thread" opens the exact LinkedIn thread;
-- without it the profile name opens the same conversation.
create function public.campaign_followups() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=my_workspace(); begin
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (
    select ct.id::text id,'campaign' source,btrim(ct.first_name||' '||ct.last_name) name,ct.company,ct.title,ct.linkedin_public_id slug,
      ct.chat_id thread,c.id campaign_id,c.name campaign,r.at,coalesce(ct.followup_done_at>=r.at,false) done
      from (select contact_id,max(sent_at) at from inbox_messages where workspace_id=ws and direction='in' group by 1) r
      join campaign_contacts ct on ct.id=r.contact_id join campaigns c on c.id=ct.campaign_id
    union all
    select r.id,'botdog',r.name,r.company,r.title,r.linkedin_public_id,null,h.id,h.name,r.replied_at,coalesce(r.followup_done_at>=r.replied_at,false)
      from history_replies r join history_campaigns h on h.workspace_id=r.workspace_id and h.id=r.campaign_id where r.workspace_id=ws
  ) x),'[]'::jsonb);
end $$;

create function public.campaign_followup_done(p_source text,p_ids text[],p_done boolean) returns int
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=my_workspace(); n int; begin
  if p_source='campaign' then
    update campaign_contacts set followup_done_at=case when p_done then now() end where workspace_id=ws and id::text=any(p_ids);
  elsif p_source='botdog' then
    update history_replies set followup_done_at=case when p_done then now() end where workspace_id=ws and id=any(p_ids);
  else raise exception 'Unknown source'; end if;
  get diagnostics n=row_count; return n;
end $$;

-- The people and the message sequence of one campaign run by this platform.
create function public.campaign_people(p_campaign uuid,p_state text default '',p_search text default '',p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=my_workspace(); q text:=lower(btrim(coalesce(p_search,''))); begin
  if not exists(select 1 from campaigns where id=p_campaign and workspace_id=ws) then
    raise exception 'Unknown campaign' using errcode='42501'; end if;
  return (with f as (select * from campaign_contacts ct where ct.campaign_id=p_campaign and ct.state<>'removed'
      and (coalesce(p_state,'')='' or ct.state=p_state)
      and (q='' or strpos(lower(ct.first_name||' '||ct.last_name||' '||ct.company),q)>0))
    select jsonb_build_object('total',(select count(*) from f),
      'steps',coalesce((select jsonb_agg(jsonb_build_object('type',s.type,'delay_days',s.delay_days,
        'text',coalesce(nullif(s.body,''),s.invite_note,'')) order by s.position) from campaign_steps s where s.campaign_id=p_campaign),'[]'::jsonb),
      'rows',coalesce((select jsonb_agg(to_jsonb(x)) from (select id,btrim(first_name||' '||last_name) name,company,title,state,
        linkedin_public_id slug,chat_id thread,invite_sent_at,connected_at,last_message_at,last_error from f
        order by last_message_at desc nulls last,invite_sent_at desc nulls last,first_name,id limit 50 offset greatest(p_offset,0)) x),'[]'::jsonb)));
end $$;

revoke all on all functions in schema campaign_engine from public,anon,authenticated;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
    and p.proname in ('campaign_history_sources','campaign_history_list','campaign_history_save','campaign_history_replies','campaign_engine_reply') loop
    execute format('revoke all on function %s from public,anon,authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
    and p.proname in ('campaign_results','campaign_followups','campaign_followup_done','campaign_people') loop
    execute format('revoke all on function %s from public,anon',f);
    execute format('grant execute on function %s to authenticated,service_role',f);
  end loop;
end $$;
