-- M3: live provider dispatch, durable send intents, pilot allow-list,
-- per-contact step text and normalized list intake. Additive only: no Radar
-- table is touched and no existing campaign data is rewritten.
-- Nothing in this file sends. A send needs ALL of: a live sender record, the
-- worker's CAMPAIGN_SENDING_ENABLED=true, and (while pilot mode is on) the
-- contact being on the pilot allow-list.

-- 1. Execution modes -------------------------------------------------------
alter table campaign_engine.sender_accounts drop constraint sender_accounts_execution_mode_check;
alter table campaign_engine.sender_accounts add constraint sender_accounts_execution_mode_check
  check (execution_mode in ('dry_run','live'));
-- A live sender must be a real provider account; a dry-run sender never is.
alter table campaign_engine.sender_accounts add constraint sender_accounts_mode_identity
  check ((execution_mode='live' and unipile_account_id ~ '^acc_[A-Za-z0-9]+$')
      or (execution_mode='dry_run' and unipile_account_id !~ '^acc_'));
alter table campaign_engine.sender_daily_counters drop constraint sender_daily_counters_execution_mode_check;
alter table campaign_engine.sender_daily_counters add constraint sender_daily_counters_execution_mode_check
  check (execution_mode in ('dry_run','live'));
alter table campaign_engine.provider_owners drop constraint provider_owners_execution_mode_check;
alter table campaign_engine.provider_owners add constraint provider_owners_execution_mode_check
  check (execution_mode in ('dry_run','live'));

-- 2. Per-contact step text -------------------------------------------------
-- {"<step position>": "text"} replaces that step's template for one contact.
alter table campaign_engine.campaign_contacts add column step_overrides jsonb not null default '{}'
  check (jsonb_typeof(step_overrides)='object');

create function campaign_engine.invalid_invite(p_text text) returns boolean language sql immutable
set search_path=pg_catalog,pg_temp as $$
  select char_length(p_text)>300 or
    p_text ~* '(https?://|www\.|[[:alnum:]-]+\.[[:alpha:]]{2,}([[:punct:][:space:]]|$))';
$$;

create function campaign_engine.contact_text(p_contact campaign_engine.campaign_contacts,
  p_step campaign_engine.campaign_steps) returns text language sql immutable
set search_path=pg_catalog,campaign_engine,pg_temp as $$
  select render_template(coalesce(nullif(p_contact.step_overrides->>p_step.position::text,''),
    case when p_step.type='invite' then p_step.invite_note else p_step.body end),to_jsonb(p_contact));
$$;

-- 3. Pilot mode ------------------------------------------------------------
create table campaign_engine.engine_settings (
  id text primary key check (id='global'),
  pilot_mode boolean not null default true
);
insert into campaign_engine.engine_settings(id) values('global');
-- Named contacts that may receive a live action while pilot mode is on.
create table campaign_engine.pilot_allowlist (
  workspace_id uuid not null,
  contact_id uuid primary key,
  approved_by text not null check (approved_by<>''),
  approved_at timestamptz not null default now(),
  foreign key (workspace_id,contact_id) references campaign_engine.campaign_contacts(workspace_id,id)
);
create function campaign_engine.pilot_limit() returns trigger language plpgsql
set search_path=pg_catalog,campaign_engine,pg_temp as $$ begin
  perform 1 from engine_settings where id='global' for update;
  if (select count(*) from pilot_allowlist)>=5 then
    raise exception 'The pilot allow-list holds at most 5 contacts';
  end if;
  return new;
end $$;
create trigger pilot_limit before insert on campaign_engine.pilot_allowlist
  for each row execute function campaign_engine.pilot_limit();

create function campaign_engine.pilot_blocks(p_sender campaign_engine.sender_accounts,p_contact uuid)
returns boolean language sql stable set search_path=pg_catalog,campaign_engine,pg_temp as $$
  select p_sender.execution_mode='live' and (select pilot_mode from engine_settings where id='global')
    and not exists(select 1 from pilot_allowlist where contact_id=p_contact);
$$;

-- 4. Durable dispatch intents ----------------------------------------------
-- Written and committed BEFORE any provider write. One open intent per action.
create table campaign_engine.dispatch_intents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  action_id uuid not null references campaign_engine.campaign_actions(id),
  contact_id uuid not null,
  sender_account_id uuid not null,
  type text not null check (type in ('invite','message','reply')),
  provider_id text not null check (provider_id<>'' and provider_id not like 'dry-run:%'),
  body_sha256 text not null,
  counter_date date not null,
  status text not null default 'intent' check (status in ('intent','sent','ambiguous','not_sent')),
  provider_ref text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  foreign key (workspace_id,contact_id) references campaign_engine.campaign_contacts(workspace_id,id)
);
create unique index dispatch_one_open_intent on campaign_engine.dispatch_intents(action_id)
  where status<>'not_sent';

do $$ declare t text; begin
  foreach t in array array['pilot_allowlist','dispatch_intents'] loop
    execute format('alter table campaign_engine.%I enable row level security',t);
    execute format('revoke all on campaign_engine.%I from public,anon,authenticated',t);
    execute format('grant select on campaign_engine.%I to authenticated',t);
    execute format('create policy own_workspace on campaign_engine.%I for select to authenticated using
      (workspace_id in (select workspace_id from public.campaign_members where user_id=auth.uid()))',t);
  end loop;
end $$;
alter table campaign_engine.engine_settings enable row level security;
revoke all on campaign_engine.engine_settings from public,anon,authenticated;
grant all on all tables in schema campaign_engine to service_role;

-- 5. Start: validate per-contact text and the pilot list, then the M2 start --
alter function public.campaign_engine_start(uuid,timestamptz) rename to start_m2;
alter function public.start_m2(uuid,timestamptz) set schema campaign_engine;
create function public.campaign_engine_start(p_campaign uuid,p_now timestamptz default now()) returns void
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare c campaigns; s sender_accounts; st campaign_steps; ct campaign_contacts; rendered text; begin
  select * into strict c from campaigns where id=p_campaign for update;
  select * into strict s from sender_accounts where id=c.sender_account_id;
  for ct in select * from campaign_contacts where campaign_id=c.id loop
    if exists(select 1 from jsonb_object_keys(ct.step_overrides) k where not exists(
        select 1 from campaign_steps where campaign_id=c.id and position::text=k and type in ('invite','message'))) then
      raise exception 'Contact text refers to an unknown step';
    end if;
    for st in select * from campaign_steps where campaign_id=c.id and type in ('invite','message') loop
      rendered:=contact_text(ct,st);
      if st.type='invite' and invalid_invite(rendered) then
        raise exception 'Invite note exceeds 300 characters or contains a link';
      end if;
      if st.type='message' and btrim(rendered)='' then raise exception 'Message cannot be blank'; end if;
    end loop;
    if pilot_blocks(s,ct.id) then raise exception 'Pilot mode: every contact must be on the allow-list'; end if;
  end loop;
  perform start_m2(p_campaign,p_now);
end $$;

-- 6. Planner: an abandoned claim that already wrote an intent is NOT retried --
alter function public.campaign_engine_plan(timestamptz,int) rename to plan_m2;
alter function public.plan_m2(timestamptz,int) set schema campaign_engine;
create function campaign_engine.mark_ambiguous(p_intent uuid,p_now timestamptz) returns void
language plpgsql set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare i dispatch_intents; begin
  select * into i from dispatch_intents where id=p_intent for update;
  if i.status<>'intent' then return; end if;
  update dispatch_intents set status='ambiguous' where id=i.id;
  update campaign_actions set status='failed',claim_token=null,
    error='Ambiguous provider outcome; reconcile before retry' where id=i.action_id and status='claimed';
  update campaign_contacts set paused=true,last_error='Ambiguous provider outcome; reconcile before retry',
    updated_at=p_now where id=i.contact_id;
end $$;
create function public.campaign_engine_plan(p_now timestamptz default now(),p_limit int default 200) returns int
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare i uuid; begin
  for i in select d.id from dispatch_intents d join campaign_actions a on a.id=d.action_id
    where d.status='intent' and a.status='claimed' and a.claimed_at<=p_now-interval '10 minutes' loop
    perform mark_ambiguous(i,p_now);
  end loop;
  return plan_m2(p_now,p_limit);
end $$;

-- 7. Claim: live work only when the worker asks for it ----------------------
drop function public.campaign_engine_claim(timestamptz);
create function public.campaign_engine_claim(p_now timestamptz default now(),p_live boolean default false) returns jsonb
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare a campaign_actions; s sender_accounts; ct campaign_contacts; usage sender_daily_counters;
  due timestamptz; day date; token uuid; begin
  -- Lock sender first. No two workers can claim work for a sender concurrently.
  for s in select x.* from sender_accounts x where x.status='active'
      and (x.execution_mode='dry_run' or p_live) and exists(
      select 1 from campaign_actions qa join campaigns c on c.id=qa.campaign_id
      join campaign_contacts cc on cc.id=qa.contact_id where qa.sender_account_id=x.id and qa.status='pending'
      and qa.scheduled_for<=p_now and c.status='running' and not cc.paused)
    order by x.next_send_at,x.id for update of x skip locked loop
    if exists(select 1 from campaign_actions where sender_account_id=s.id and status='claimed') then continue; end if;
    a:=null;
    select a0.* into a from campaign_actions a0 join campaigns c0 on c0.id=a0.campaign_id
      join campaign_contacts ct0 on ct0.id=a0.contact_id
      where a0.sender_account_id=s.id and a0.status='pending' and a0.scheduled_for<=p_now
      and c0.status='running' and not ct0.paused and not pilot_blocks(s,a0.contact_id)
      order by a0.scheduled_for,a0.id limit 1 for update of a0 skip locked;
    if a.id is null then continue; end if;
    select * into ct from campaign_contacts where id=a.contact_id for update;
    if ct.state in ('finished','replied','failed','removed','invite_expired') then
      update campaign_actions set status='skipped',error='Contact stopped' where id=a.id; continue;
    end if;
    due:=next_window(s.id,p_now);
    if a.type in ('invite','message','reply') then due:=next_window(s.id,greatest(due,s.next_send_at)); end if;
    if due>p_now then update campaign_actions set scheduled_for=due where id=a.id; continue; end if;
    day:=(p_now at time zone s.timezone)::date;
    insert into sender_daily_counters(workspace_id,sender_account_id,date,execution_mode)
      values(s.workspace_id,s.id,day,s.execution_mode) on conflict do nothing;
    select * into usage from sender_daily_counters where sender_account_id=s.id and date=day for update;
    if (a.type='invite' and usage.invites_sent>=s.daily_invite_limit) or
       (a.type in ('message','reply') and usage.messages_sent>=s.daily_message_limit) then
      update campaign_actions set scheduled_for=next_window(s.id,((day+1)+time '00:00') at time zone s.timezone) where id=a.id;
      continue;
    end if;
    -- One provider request per action: the shared limiter covers every one.
    due:=take_token(p_now);
    if due>p_now then update campaign_actions set scheduled_for=due where id=a.id; continue; end if;
    token:=gen_random_uuid();
    update campaign_actions set status='claimed',claimed_at=p_now,claim_token=token where id=a.id;
    if a.type in ('invite','message','reply') then
      update sender_accounts set next_send_at=p_now+make_interval(secs=>120+floor(random()*361)::int) where id=s.id;
    end if;
    return jsonb_build_object('id',a.id,'claim_token',token,'type',a.type,'contact_id',a.contact_id,
      'mode',s.execution_mode)||case when s.execution_mode='live' then jsonb_build_object(
      'account',s.unipile_account_id,'public_id',ct.linkedin_public_id) else '{}'::jsonb end;
  end loop;
  return null;
end $$;

-- 8. Complete: dry-run actions, and live READS (lookup, visit) only ---------
-- Live invitations and messages can only finish through dispatch_confirm.
drop function public.campaign_engine_complete(uuid,uuid,timestamptz);
create function public.campaign_engine_complete(p_action uuid,p_token uuid,p_now timestamptz default now(),
  p_result jsonb default null) returns boolean
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare a campaign_actions; ct campaign_contacts; s sender_accounts; st campaign_steps; owner uuid;
  rendered text; usage sender_daily_counters; live boolean; distance text; begin
  -- Sender -> action -> contact lock order matches claim/retry.
  select s0.* into s from sender_accounts s0 join campaign_actions a0 on a0.sender_account_id=s0.id where a0.id=p_action for update of s0;
  select * into a from campaign_actions where id=p_action for update;
  if a.status is distinct from 'claimed' or a.claim_token is distinct from p_token or a.claimed_at<=p_now-interval '10 minutes' then return false; end if;
  live:=s.execution_mode='live';
  if live and a.type in ('invite','message','reply') then raise exception 'Live sends complete through dispatch confirmation'; end if;
  select * into ct from campaign_contacts where id=a.contact_id for update;
  if s.status<>'active' or ct.paused or next_window(s.id,p_now)>p_now or not exists(select 1 from campaigns where id=a.campaign_id and status='running') then
    update campaign_actions set status='pending',claim_token=null,claimed_at=null where id=a.id; return false;
  end if;
  if ct.state in ('finished','replied','failed','removed','invite_expired') then
    update campaign_actions set status='skipped',claim_token=null,error='Contact stopped' where id=a.id; return false;
  end if;
  if a.type in ('invite','message','reply') then
    -- Recheck at completion: a lease can cross local midnight or an operator
    -- can lower the cap after claim. Count on the actual completion date.
    insert into sender_daily_counters(workspace_id,sender_account_id,date,execution_mode)
      values(s.workspace_id,s.id,(p_now at time zone s.timezone)::date,s.execution_mode) on conflict do nothing;
    select * into usage from sender_daily_counters where sender_account_id=s.id and date=(p_now at time zone s.timezone)::date for update;
    if (a.type='invite' and usage.invites_sent>=s.daily_invite_limit) or
      (a.type in ('message','reply') and usage.messages_sent>=s.daily_message_limit) then
      update campaign_actions set status='pending',claim_token=null,claimed_at=null,
        scheduled_for=next_window(s.id,(((p_now at time zone s.timezone)::date+1)+time '00:00') at time zone s.timezone) where id=a.id;
      return false;
    end if;
  end if;
  if a.type='lookup' then
    if live then
      -- Real identity and network distance from the provider's answer.
      ct.provider_id:=p_result->>'provider_id'; distance:=p_result->>'network_distance';
      if coalesce(ct.provider_id,'')='' or ct.provider_id like 'dry-run:%' then raise exception 'Live lookup needs a provider identity'; end if;
    else
      -- Deterministic fake identity; never a real LinkedIn provider ID.
      ct.provider_id:='dry-run:'||lower(ct.linkedin_public_id); distance:=ct.simulation_network_distance;
    end if;
    insert into provider_owners(workspace_id,provider_id,execution_mode,contact_id)
      values(ct.workspace_id,ct.provider_id,s.execution_mode,ct.id) on conflict do nothing;
    select contact_id into owner from provider_owners where workspace_id=ct.workspace_id
      and provider_id=ct.provider_id and execution_mode=s.execution_mode;
    if owner<>ct.id then
      update campaign_contacts set state='removed',last_error='Provider already enrolled in this workspace',updated_at=p_now where id=ct.id;
      update campaign_actions set status='skipped',result=jsonb_build_object('dry_run',not live,'reason','duplicate_provider') where id=a.id;
      return true;
    end if;
    update campaign_contacts set provider_id=ct.provider_id,
      state=case when distance='FIRST_DEGREE' then 'connected' else 'looked_up' end,
      connected_at=case when distance='FIRST_DEGREE' then p_now else null end,
      next_action_at=p_now,updated_at=p_now where id=ct.id;
  else
    select * into st from campaign_steps where id=a.step_id;
    -- Validate at execution too; only metadata, never message text, enters action logs.
    begin
      rendered:=contact_text(ct,st);
      if a.type='invite' and invalid_invite(rendered) then raise exception 'Invalid rendered invitation'; end if;
      if a.type in ('message','reply') and btrim(rendered)='' then raise exception 'Empty message'; end if;
    exception when others then
      update campaign_actions set status='failed',error='Template validation failed',claim_token=null where id=a.id;
      update campaign_contacts set state='failed',last_error='Template validation failed',updated_at=p_now where id=ct.id;
      return true;
    end;
    if a.type='invite' then
      update campaign_contacts set state='invite_sent',invite_id='dry-run:'||a.id,invite_sent_at=p_now,
        current_step=st.position,next_action_at=p_now,updated_at=p_now where id=ct.id;
    elsif a.type in ('message','reply') then
      if ct.state not in ('connected','messaging') then raise exception 'Connection required'; end if;
      update campaign_contacts set state='messaging',chat_id=coalesce(chat_id,'dry-run:'||ct.id),last_message_at=p_now,
        current_step=st.position,next_action_at=p_now,updated_at=p_now where id=ct.id;
    elsif a.type='visit' then
      update campaign_contacts set current_step=st.position,next_action_at=p_now,updated_at=p_now where id=ct.id;
    end if;
    if a.type in ('invite','message','reply') then
      update sender_daily_counters set invites_sent=invites_sent+case when a.type='invite' then 1 else 0 end,
        messages_sent=messages_sent+case when a.type in ('message','reply') then 1 else 0 end
        where sender_account_id=s.id and date=(p_now at time zone s.timezone)::date;
      update sender_accounts set next_send_at=next_send_at+(p_now-a.claimed_at) where id=s.id;
    end if;
  end if;
  update campaign_actions set status='done',result=jsonb_build_object('dry_run',not live,'type',a.type,'completed_at',p_now),error=null
    where id=a.id;
  return true;
end $$;

-- 9. Live dispatch ----------------------------------------------------------
-- Step 1 of a live send. Every gate is rechecked, the send is counted and the
-- intent is committed before the worker is given anything to send.
create function public.campaign_engine_dispatch_begin(p_action uuid,p_token uuid,p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare a campaign_actions; ct campaign_contacts; s sender_accounts; st campaign_steps;
  usage sender_daily_counters; rendered text; day date; intent uuid; begin
  select s0.* into s from sender_accounts s0 join campaign_actions a0 on a0.sender_account_id=s0.id where a0.id=p_action for update of s0;
  select * into a from campaign_actions where id=p_action for update;
  if a.status is distinct from 'claimed' or a.claim_token is distinct from p_token or a.claimed_at<=p_now-interval '10 minutes' then
    return jsonb_build_object('refused','stale_claim');
  end if;
  if s.execution_mode<>'live' or a.type not in ('invite','message','reply') then raise exception 'Not a live send'; end if;
  select * into ct from campaign_contacts where id=a.contact_id for update;
  if exists(select 1 from dispatch_intents where action_id=a.id and status<>'not_sent') then
    -- A provider write may already have happened for this action. Never send again.
    perform mark_ambiguous(d.id,p_now) from dispatch_intents d where d.action_id=a.id and d.status='intent';
    update campaign_actions set status='failed',claim_token=null,error='Ambiguous provider outcome; reconcile before retry'
      where id=a.id and status='claimed';
    return jsonb_build_object('refused','intent_exists');
  end if;
  if pilot_blocks(s,ct.id) then
    update campaign_actions set status='skipped',claim_token=null,error='Not on the pilot allow-list' where id=a.id;
    return jsonb_build_object('refused','pilot');
  end if;
  if ct.state in ('finished','replied','failed','removed','invite_expired') then
    update campaign_actions set status='skipped',claim_token=null,error='Contact stopped' where id=a.id;
    return jsonb_build_object('refused','contact_stopped');
  end if;
  day:=(p_now at time zone s.timezone)::date;
  insert into sender_daily_counters(workspace_id,sender_account_id,date,execution_mode)
    values(s.workspace_id,s.id,day,'live') on conflict do nothing;
  select * into usage from sender_daily_counters where sender_account_id=s.id and date=day for update;
  if s.status<>'active' or ct.paused or next_window(s.id,p_now)>p_now
    or not exists(select 1 from campaigns where id=a.campaign_id and status='running') then
    update campaign_actions set status='pending',claim_token=null,claimed_at=null where id=a.id;
    return jsonb_build_object('refused','gate');
  end if;
  if (a.type='invite' and usage.invites_sent>=s.daily_invite_limit) or
     (a.type in ('message','reply') and usage.messages_sent>=s.daily_message_limit) then
    update campaign_actions set status='pending',claim_token=null,claimed_at=null,
      scheduled_for=next_window(s.id,((day+1)+time '00:00') at time zone s.timezone) where id=a.id;
    return jsonb_build_object('refused','daily_cap');
  end if;
  select * into st from campaign_steps where id=a.step_id;
  begin
    if coalesce(ct.provider_id,'')='' or ct.provider_id like 'dry-run:%' then raise exception 'No live identity'; end if;
    if a.type<>'invite' and ct.state not in ('connected','messaging') then raise exception 'Connection required'; end if;
    rendered:=contact_text(ct,st);
    if a.type='invite' and invalid_invite(rendered) then raise exception 'Invalid rendered invitation'; end if;
    if a.type<>'invite' and btrim(rendered)='' then raise exception 'Empty message'; end if;
  exception when others then
    update campaign_actions set status='failed',error='Send validation failed',claim_token=null where id=a.id;
    update campaign_contacts set state='failed',last_error='Send validation failed',updated_at=p_now where id=ct.id;
    return jsonb_build_object('refused','validation');
  end;
  insert into dispatch_intents(workspace_id,action_id,contact_id,sender_account_id,type,provider_id,body_sha256,counter_date,created_at)
    values(a.workspace_id,a.id,ct.id,s.id,a.type,ct.provider_id,encode(sha256(convert_to(rendered,'UTF8')),'hex'),day,p_now)
    returning id into intent;
  -- Counted at intent time: an ambiguous outcome still uses up today's allowance.
  update sender_daily_counters set invites_sent=invites_sent+case when a.type='invite' then 1 else 0 end,
    messages_sent=messages_sent+case when a.type<>'invite' then 1 else 0 end where sender_account_id=s.id and date=day;
  return jsonb_build_object('intent',intent,'type',a.type,'account',s.unipile_account_id,
    'provider_id',ct.provider_id,'chat_id',ct.chat_id,'text',rendered);
end $$;

-- Step 2a: the provider confirmed the send (worker, or a later reconcile).
create function public.campaign_engine_dispatch_confirm(p_intent uuid,p_result jsonb default '{}',p_now timestamptz default now()) returns boolean
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare i dispatch_intents; a campaign_actions; ct campaign_contacts; st campaign_steps; begin
  perform 1 from sender_accounts s join dispatch_intents d on d.sender_account_id=s.id where d.id=p_intent for update of s;
  select * into i from dispatch_intents where id=p_intent for update;
  if i.status is null or i.status not in ('intent','ambiguous') then return false; end if;
  select * into a from campaign_actions where id=i.action_id for update;
  select * into ct from campaign_contacts where id=i.contact_id for update;
  select * into st from campaign_steps where id=a.step_id;
  -- The send happened: record it whatever became of the claim. A reply or a
  -- removal that arrived meanwhile keeps its stop state.
  update campaign_contacts set
    state=case when state in ('replied','removed','failed','finished','invite_expired') then state
      when i.type='invite' then 'invite_sent' else 'messaging' end,
    invite_id=case when i.type='invite' then coalesce(p_result->>'invite_id',invite_id) else invite_id end,
    invite_sent_at=case when i.type='invite' then p_now else invite_sent_at end,
    chat_id=case when i.type='invite' then chat_id else coalesce(chat_id,p_result->>'chat_id') end,
    last_message_at=case when i.type='invite' then last_message_at else p_now end,
    current_step=greatest(current_step,st.position),next_action_at=p_now,updated_at=p_now,
    paused=case when last_error like 'Ambiguous provider outcome%' then false else paused end,
    last_error=case when last_error like 'Ambiguous provider outcome%' then null else last_error end
    where id=ct.id;
  update campaign_actions set status='done',claim_token=null,error=null,
    result=jsonb_build_object('dry_run',false,'type',i.type,'completed_at',p_now,'intent',i.id) where id=a.id;
  update dispatch_intents set status='sent',resolved_at=p_now,
    provider_ref=coalesce(p_result->>'invite_id',p_result->>'message_id',p_result->>'chat_id') where id=i.id;
  return true;
end $$;

-- Step 2b: the provider definitely did NOT send (it answered 4xx or 429, or a
-- reconcile proved it). Frees the action for the normal retry rules.
create function public.campaign_engine_dispatch_release(p_intent uuid,p_now timestamptz default now()) returns boolean
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare i dispatch_intents; begin
  perform 1 from sender_accounts s join dispatch_intents d on d.sender_account_id=s.id where d.id=p_intent for update of s;
  select * into i from dispatch_intents where id=p_intent for update;
  if i.status is null or i.status not in ('intent','ambiguous') then return false; end if;
  update dispatch_intents set status='not_sent',resolved_at=p_now where id=i.id;
  update sender_daily_counters set invites_sent=greatest(invites_sent-case when i.type='invite' then 1 else 0 end,0),
    messages_sent=greatest(messages_sent-case when i.type<>'invite' then 1 else 0 end,0)
    where sender_account_id=i.sender_account_id and date=i.counter_date;
  if i.status='ambiguous' then
    update campaign_actions set status='pending',claimed_at=null,claim_token=null,error=null,scheduled_for=p_now
      where id=i.action_id and status='failed';
    update campaign_contacts set paused=false,last_error=null,updated_at=p_now
      where id=i.contact_id and last_error like 'Ambiguous provider outcome%';
  end if;
  return true;
end $$;

-- Step 2c: no trustworthy answer (timeout, network error, 5xx on a write).
create function public.campaign_engine_dispatch_ambiguous(p_intent uuid,p_now timestamptz default now()) returns void
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$ begin
  perform 1 from sender_accounts s join dispatch_intents d on d.sender_account_id=s.id where d.id=p_intent for update of s;
  perform mark_ambiguous(p_intent,p_now);
end $$;

-- Retry rules are unchanged, but never apply while a send may have happened.
alter function public.campaign_engine_retry(uuid,uuid,int,text,int,timestamptz) rename to retry_m2;
alter function public.retry_m2(uuid,uuid,int,text,int,timestamptz) set schema campaign_engine;
create function public.campaign_engine_retry(p_action uuid,p_token uuid,p_status int,p_code text default '',
  p_retry_seconds int default null,p_now timestamptz default now()) returns boolean
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$ begin
  if exists(select 1 from dispatch_intents where action_id=p_action and status in ('intent','ambiguous')) then return false; end if;
  return retry_m2(p_action,p_token,p_status,p_code,p_retry_seconds,p_now);
end $$;

-- 10. Normalized intake: a prospect list becomes an engine campaign ----------
create function public.campaign_engine_create_campaign(p_workspace uuid,p_sender uuid,p_name text,
  p_steps jsonb,p_settings jsonb default '{"accept_timeout_days":21}') returns uuid
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare c uuid; begin
  if btrim(coalesce(p_name,''))='' or jsonb_typeof(p_steps)<>'array' or jsonb_array_length(p_steps)=0 then
    raise exception 'A campaign needs a name and steps';
  end if;
  insert into campaigns(workspace_id,sender_account_id,name,settings) values(p_workspace,p_sender,p_name,p_settings) returning id into c;
  insert into campaign_steps(workspace_id,campaign_id,position,type,delay_days,body,invite_note)
    select p_workspace,c,(o-1)::int,e->>'type',coalesce((e->>'delay_days')::int,0),coalesce(e->>'body',''),e->>'invite_note'
    from jsonb_array_elements(p_steps) with ordinality x(e,o);
  return c;
end $$;

-- Adds contacts to a DRAFT campaign. Deduplicates on the LinkedIn public id and
-- never enrolls someone who is already in another campaign of the workspace.
create function public.campaign_engine_import_contacts(p_campaign uuid,p_contacts jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare c campaigns; s sender_accounts; e jsonb; slug text; added int:=0; duplicate int:=0; enrolled int:=0; invalid int:=0; begin
  select * into strict c from campaigns where id=p_campaign for update;
  if c.status<>'draft' then raise exception 'Contacts are added while the campaign is a draft'; end if;
  if jsonb_typeof(p_contacts)<>'array' or jsonb_array_length(p_contacts)>5000 then raise exception 'Invalid contact list'; end if;
  select * into strict s from sender_accounts where id=c.sender_account_id;
  for e in select * from jsonb_array_elements(p_contacts) loop
    slug:=lower(btrim(coalesce(e->>'linkedin_public_id','')));
    if slug ~ 'linkedin\.com/in/' then slug:=substring(slug from 'linkedin\.com/in/([^/?#]+)'); end if;
    if coalesce(slug,'')='' or slug ~ '[/[:space:]]' or
      (e ? 'step_overrides' and jsonb_typeof(e->'step_overrides')<>'object') then invalid:=invalid+1; continue; end if;
    if exists(select 1 from campaign_contacts where campaign_id=c.id and lower(linkedin_public_id)=slug) then
      duplicate:=duplicate+1; continue;
    end if;
    if exists(select 1 from campaign_contacts x join campaigns xc on xc.id=x.campaign_id
        join sender_accounts xs on xs.id=xc.sender_account_id
        where x.workspace_id=c.workspace_id and x.campaign_id<>c.id and lower(x.linkedin_public_id)=slug
        and x.state<>'removed' and xs.execution_mode=s.execution_mode) then
      enrolled:=enrolled+1; continue;
    end if;
    insert into campaign_contacts(workspace_id,campaign_id,radar_prospect_id,linkedin_public_id,first_name,last_name,company,title,step_overrides)
      values(c.workspace_id,c.id,nullif(e->>'radar_prospect_id',''),slug,coalesce(e->>'first_name',''),coalesce(e->>'last_name',''),
        coalesce(e->>'company',''),coalesce(e->>'title',''),coalesce(e->'step_overrides','{}'));
    added:=added+1;
  end loop;
  return jsonb_build_object('added',added,'duplicate',duplicate,'already_enrolled',enrolled,'invalid',invalid);
end $$;

-- The exact text every contact would receive at every step. Sends nothing.
create function public.campaign_engine_preview(p_campaign uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('contact_id',ct.id,'linkedin_public_id',ct.linkedin_public_id,
    'name',btrim(ct.first_name||' '||ct.last_name),'company',ct.company,'on_pilot_list',
    exists(select 1 from pilot_allowlist p where p.contact_id=ct.id),'steps',(
      select jsonb_agg(jsonb_build_object('position',st.position,'type',st.type,'delay_days',st.delay_days,
        'personalised',coalesce(ct.step_overrides->>st.position::text,'')<>'',
        'text',contact_text(ct,st),'characters',char_length(contact_text(ct,st))) order by st.position)
      from campaign_steps st where st.campaign_id=ct.campaign_id and st.type in ('invite','message')))
    order by ct.last_name,ct.first_name,ct.id),'[]'::jsonb)
  from campaign_contacts ct where ct.campaign_id=p_campaign;
$$;

-- Any server-side provider call outside the queue reserves here first.
create function public.campaign_engine_reserve_provider() returns int
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare allowed timestamptz; at timestamptz:=clock_timestamp(); begin
  allowed:=take_token(at);
  return greatest(0,ceil(extract(epoch from allowed-at)))::int;
end $$;

revoke all on all functions in schema campaign_engine from public,anon,authenticated;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname like 'campaign_engine_%' loop
    execute format('revoke all on function %s from public,anon,authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
end $$;
