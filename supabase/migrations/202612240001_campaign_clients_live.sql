-- One workspace per client, LinkedIn connected by its owner, campaigns started
-- from the app, and replies/acceptances detected by polling. Additive: no
-- existing campaign, contact or Radar row is rewritten.

-- 1. A LinkedIn account belongs to exactly one workspace ---------------------
create unique index sender_one_live_workspace on campaign_engine.sender_accounts(unipile_account_id)
  where execution_mode='live';
alter table campaign_engine.sender_accounts add column checked_at timestamptz not null default '-infinity';
alter table campaign_engine.sender_accounts add column health text;
alter table campaign_engine.campaign_contacts add column replies_checked_at timestamptz;
alter table campaign_engine.campaigns add column app_campaign_id text;
create unique index campaign_app_id on campaign_engine.campaigns(workspace_id,app_campaign_id)
  where app_campaign_id is not null;

-- Which Radar account a member imports from. Set by an administrator only: people
-- often sign in to Radar and to Campaign with different email addresses.
alter table public.campaign_members add column radar_owner text;

-- New client workspace. Sending starts stopped ("Stop all sending" is on).
create function public.campaign_engine_create_workspace(p_name text,p_timezone text default 'America/New_York') returns uuid
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare w uuid; begin
  if btrim(coalesce(p_name,''))='' then raise exception 'A workspace needs a name'; end if;
  if not exists(select 1 from pg_timezone_names where name=p_timezone) then raise exception 'Unknown timezone'; end if;
  select id into w from public.campaign_workspaces where lower(name)=lower(btrim(p_name));
  if w is not null then return w; end if;
  insert into public.campaign_workspaces(id,name,data) values(gen_random_uuid(),btrim(p_name),jsonb_build_object(
    'clients',jsonb_build_array(jsonb_build_object('id','main','name',btrim(p_name),'key',upper(left(btrim(p_name),1)))),
    'campaigns','[]'::jsonb,'people','[]'::jsonb,'enrollments','[]'::jsonb,'senders','[]'::jsonb,
    'conversations','[]'::jsonb,'activities','[]'::jsonb,'blacklist','[]'::jsonb,'snippets','[]'::jsonb,'templates','[]'::jsonb,
    'settings',jsonb_build_object('timezone',p_timezone,'digest',false,'notifications',true,'killSwitch',true)))
    returning id into w;
  return w;
end $$;

-- Connected LinkedIn account -> engine sender + the sender shown in the app, in
-- one transaction. Reconnecting the same account reactivates it.
create function public.campaign_engine_attach_sender(p_workspace uuid,p_account text,p_name text,
  p_client text default null,p_invites int default 5,p_messages int default 20) returns uuid
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare w public.campaign_workspaces; s sender_accounts; tz text; label text:=coalesce(nullif(btrim(p_name),''),'LinkedIn sender'); client text; begin
  select * into strict w from public.campaign_workspaces where id=p_workspace for update;
  select * into s from sender_accounts where unipile_account_id=p_account and execution_mode='live' for update;
  if s.id is not null and s.workspace_id<>p_workspace then
    raise exception 'This LinkedIn account is already connected to another workspace';
  end if;
  tz:=coalesce(w.data->'settings'->>'timezone','America/New_York');
  if s.id is null then
    insert into sender_accounts(workspace_id,unipile_account_id,label,timezone,daily_invite_limit,daily_message_limit,execution_mode,health)
      values(p_workspace,p_account,label,tz,p_invites,p_messages,'live','connected') returning * into s;
  else
    -- Only a lost connection is repaired here. A manual or refusal pause stays.
    update sender_accounts set health='connected',
      status=case when status='disconnected' then 'active' else status end,
      paused_reason=case when status='disconnected' then null else paused_reason end where id=s.id;
  end if;
  client:=coalesce(nullif(p_client,''),w.data->'clients'->0->>'id');
  if client is null then
    client:='main';
    w.data:=jsonb_set(w.data,'{clients}',jsonb_build_array(jsonb_build_object('id',client,'name',w.name,'key',upper(left(w.name,1)))));
  end if;
  if exists(select 1 from jsonb_array_elements(w.data->'senders') x where x->>'providerId'=p_account) then
    w.data:=jsonb_set(w.data,'{senders}',(select jsonb_agg(case when x->>'providerId'=p_account
      then x||'{"status":"Connected"}' else x end) from jsonb_array_elements(w.data->'senders') x));
  else
    w.data:=jsonb_set(w.data,'{senders}',(w.data->'senders')||jsonb_build_array(jsonb_build_object(
      'id',s.id::text,'clientId',client,'name',label,'initials',upper(left(label,1)||coalesce(left(nullif(split_part(label,' ',2),''),1),'')),
      'status','Connected','providerId',p_account,'accountType','LinkedIn','timezone',tz,
      'limits',jsonb_build_object('invite',s.daily_invite_limit,'visit',30,'message',s.daily_message_limit,'inmail',7,'company',15,'react',10))));
  end if;
  update public.campaign_workspaces set data=w.data,revision=revision+1,updated_at=now() where id=w.id;
  return s.id;
end $$;

-- 2. "Stop all sending" in a workspace really stops that workspace -----------
create function campaign_engine.workspace_stopped(p_workspace uuid) returns boolean language sql stable
set search_path=pg_catalog,pg_temp as $$
  select coalesce((select (data->'settings'->>'killSwitch')::boolean from public.campaign_workspaces where id=p_workspace),false);
$$;
-- Two small edits to the installed functions; each must match exactly once.
do $$ declare src text; edited text; begin
  src:=pg_get_functiondef('campaign_engine.claim_m3(timestamptz,boolean)'::regprocedure);
  edited:=replace(src,'(x.execution_mode=''dry_run'' or p_live) and exists(',
    '(x.execution_mode=''dry_run'' or p_live) and not workspace_stopped(x.workspace_id) and exists(');
  if edited=src or length(edited)-length(src)<>length(' and not workspace_stopped(x.workspace_id)') then raise exception 'claim_m3 changed; review this migration'; end if;
  execute edited;
  src:=pg_get_functiondef('public.campaign_engine_dispatch_begin(uuid,uuid,timestamptz)'::regprocedure);
  edited:=replace(src,'''chat_id'',ct.chat_id,''text'',rendered)','''chat_id'',ct.chat_id,''text'',rendered,''contact_id'',ct.id,''since'',ct.last_message_at)');
  edited:=replace(edited,'if s.status<>''active'' or ct.paused or','if s.status<>''active'' or workspace_stopped(s.workspace_id) or ct.paused or');
  if position('''since''' in edited)=0 or position('workspace_stopped' in edited)=0 then raise exception 'dispatch_begin changed; review this migration'; end if;
  execute edited;
  -- "Refused by LinkedIn" counts real refusals only, not sends we cancelled ourselves.
  src:=pg_get_functiondef('public.campaign_engine_live()'::regprocedure);
  edited:=replace(src,'i.status=''not_sent'')','i.status=''not_sent'' and i.refusal is not null)');
  if edited=src then raise exception 'campaign_engine_live changed; review this migration'; end if;
  execute edited;
end $$;

-- 3. Start, pause and resume from the app ------------------------------------
-- The server compiled the draft; this enrols, starts and marks it Running, or
-- changes nothing at all.
create function public.campaign_engine_launch(p_workspace uuid,p_app_campaign text,p_account text,p_name text,
  p_steps jsonb,p_contacts jsonb,p_settings jsonb,p_schedule jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,campaign_engine,public,pg_temp as $$
declare w public.campaign_workspaces; s sender_accounts; c uuid; result jsonb; begin
  select * into strict w from public.campaign_workspaces where id=p_workspace for update;
  if not exists(select 1 from jsonb_array_elements(w.data->'campaigns') x where x->>'id'=p_app_campaign and x->>'status'='Draft') then
    raise exception 'Only a draft campaign can be started';
  end if;
  if workspace_stopped(p_workspace) then raise exception 'Sending is stopped for this workspace. Resume it in Settings first'; end if;
  select * into s from sender_accounts where workspace_id=p_workspace and unipile_account_id=p_account and execution_mode='live';
  if s.id is null then raise exception 'Connect a LinkedIn account before starting'; end if;
  if s.status<>'active' then raise exception 'This LinkedIn account is % (%)',s.status,coalesce(s.paused_reason,'no reason recorded'); end if;
  -- The hours and daily limits chosen in the app apply to the LinkedIn account.
  update sender_accounts set timezone=p_schedule->>'timezone',
    working_days=(select array_agg(x::int order by x::int) from jsonb_array_elements_text(p_schedule->'days') x),
    working_hours_start=(p_schedule->>'start')::time,working_hours_end=(p_schedule->>'end')::time,
    daily_invite_limit=least(greatest((p_schedule->>'invites')::int,1),25),
    daily_message_limit=least(greatest((p_schedule->>'messages')::int,1),80) where id=s.id;
  c:=public.campaign_engine_create_campaign(p_workspace,s.id,p_name,p_steps,p_settings);
  result:=public.campaign_engine_import_contacts(c,p_contacts);
  if (result->>'added')::int=0 then raise exception 'Every prospect is already in another campaign'; end if;
  update campaigns set app_campaign_id=p_app_campaign where id=c;
  perform public.campaign_engine_start(c,now());
  update public.campaign_workspaces set revision=revision+1,updated_at=now(),
    data=jsonb_set(w.data,'{campaigns}',(select jsonb_agg(case when x->>'id'=p_app_campaign
      then x||jsonb_build_object('status','Running','startedAt',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) else x end)
      from jsonb_array_elements(w.data->'campaigns') x)) where id=p_workspace;
  return result||jsonb_build_object('campaign',c);
end $$;

create function public.campaign_engine_set_campaign(p_workspace uuid,p_app_campaign text,p_status text) returns void
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare c campaigns; w public.campaign_workspaces; begin
  if p_status not in ('running','paused','archived') then raise exception 'Unknown campaign state'; end if;
  select * into strict w from public.campaign_workspaces where id=p_workspace for update;
  select * into c from campaigns where workspace_id=p_workspace and app_campaign_id=p_app_campaign for update;
  if c.id is null then raise exception 'This campaign has not been started'; end if;
  if c.status='archived' or (c.status='completed' and p_status<>'archived') then raise exception 'This campaign is %',c.status; end if;
  update campaigns set status=p_status where id=c.id;
  if p_status='archived' then
    update campaign_actions set status='skipped',error='Campaign archived' where campaign_id=c.id and status='pending';
  end if;
  update public.campaign_workspaces set revision=revision+1,updated_at=now(),
    data=jsonb_set(w.data,'{campaigns}',(select jsonb_agg(case when x->>'id'=p_app_campaign
      then x||jsonb_build_object('status',initcap(p_status)) else x end) from jsonb_array_elements(w.data->'campaigns') x))
    where id=p_workspace;
end $$;

-- 4. Reply and acceptance detection ------------------------------------------
-- The sender that has waited longest, with the people still worth checking.
create function public.campaign_engine_watch(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare s sender_accounts; begin
  select x.* into s from sender_accounts x where x.execution_mode='live' and x.checked_at<=p_now-interval '4 minutes'
    and exists(select 1 from campaigns c where c.sender_account_id=x.id and c.started_at is not null)
    order by x.checked_at,x.id limit 1 for update skip locked;
  if s.id is null then return null; end if;
  update sender_accounts set checked_at=p_now where id=s.id;
  return jsonb_build_object('sender',s.id,'account',s.unipile_account_id,'status',s.status,
    'invited',coalesce((select jsonb_agg(jsonb_build_object('id',ct.id,'provider_id',ct.provider_id))
      from campaign_contacts ct join campaigns c on c.id=ct.campaign_id
      where c.sender_account_id=s.id and ct.state='invite_sent'),'[]'::jsonb),
    'messaged',coalesce((select jsonb_agg(m) from (select jsonb_build_object('id',ct.id,'provider_id',ct.provider_id,
        'chat_id',ct.chat_id,'since',ct.last_message_at,'checked',ct.replies_checked_at) m
      from campaign_contacts ct join campaigns c on c.id=ct.campaign_id
      where c.sender_account_id=s.id and ct.chat_id is not null and ct.state in ('messaging','finished')
        and ct.last_message_at>p_now-interval '45 days'
      order by ct.replies_checked_at nulls first,ct.last_message_at limit 500) q),'[]'::jsonb));
end $$;

create function public.campaign_engine_checked(p_contacts uuid[],p_now timestamptz default now()) returns void
language sql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
  update campaign_contacts set replies_checked_at=p_now where id=any(p_contacts);
$$;

-- A reply stops the sequence and is kept for the inbox. Idempotent on message id.
create function public.campaign_engine_reply(p_contact uuid,p_chat text,p_message text,p_text text,p_at timestamptz) returns boolean
language plpgsql security definer set search_path=pg_catalog,campaign_engine,public,pg_temp as $$
declare ct campaign_contacts; begin
  select * into strict ct from campaign_contacts where id=p_contact;
  insert into inbox_messages(workspace_id,contact_id,chat_id,direction,text,sent_at,unipile_message_id)
    values(ct.workspace_id,ct.id,p_chat,'in',left(coalesce(p_text,''),8000),p_at,p_message) on conflict (unipile_message_id) do nothing;
  return public.campaign_engine_event(p_contact,'replied','reply:'||p_message,'{}'::jsonb,now());
end $$;

create function public.campaign_engine_health(p_sender uuid,p_health text) returns void
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$ begin
  update sender_accounts set health=left(p_health,60),
    status=case when p_health<>'connected' and status='active' then 'disconnected'
      when p_health='connected' and status='disconnected' then 'active' else status end,
    paused_reason=case when p_health<>'connected' and status='active' then 'account.status.disconnected'
      when p_health='connected' and status='disconnected' then null else paused_reason end
    where id=p_sender;
end $$;

-- 5. What a signed-in member sees --------------------------------------------
create function public.campaign_engine_inbox() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid; begin
  select workspace_id into ws from public.campaign_members where user_id=auth.uid();
  if ws is null then raise exception 'No Campaign workspace membership.' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(r) from (select jsonb_build_object('id',m.id,'at',m.sent_at,'text',m.text,
      'name',btrim(ct.first_name||' '||ct.last_name),'company',ct.company,'profile','https://www.linkedin.com/in/'||ct.linkedin_public_id,
      'campaign',c.name) r from inbox_messages m join campaign_contacts ct on ct.id=m.contact_id
      join campaigns c on c.id=ct.campaign_id where m.workspace_id=ws and m.direction='in' order by m.sent_at desc limit 200) x),'[]'::jsonb);
end $$;
create function public.campaign_me() returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('workspace',w.name,'role',m.role) from public.campaign_members m
    join public.campaign_workspaces w on w.id=m.workspace_id where m.user_id=auth.uid();
$$;

revoke all on all functions in schema campaign_engine from public,anon,authenticated;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('campaign_engine_create_workspace','campaign_engine_attach_sender',
      'campaign_engine_launch','campaign_engine_set_campaign','campaign_engine_watch','campaign_engine_checked',
      'campaign_engine_reply','campaign_engine_health') loop
    execute format('revoke all on function %s from public,anon,authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
end $$;
revoke all on function public.campaign_engine_inbox(),public.campaign_me() from public,anon;
grant execute on function public.campaign_engine_inbox(),public.campaign_me() to authenticated,service_role;
