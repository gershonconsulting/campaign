-- One tree for every campaign: LinkedIn is asked first, then each person follows their side.
--   Not connected -> invitation -> waiting -> accepted -> message -> follow-ups (not accepted: it stops)
--   Connected     -> message -> follow-ups
-- A step without a side is for everyone, so campaigns without a tree behave exactly as before.
alter table campaign_engine.campaign_steps add column side text check (side in ('connected','new')),
  add constraint invite_side check (type<>'invite' or side is distinct from 'connected');
-- Set by the lookup. Null = started before the tree existed: keeps the original sequence.
alter table campaign_engine.campaign_contacts add column side text check (side in ('connected','new'));

-- Started campaigns stay locked, except while campaign_engine_add_side adds the missing side.
CREATE OR REPLACE FUNCTION campaign_engine.lock_steps()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'campaign_engine', 'pg_temp'
AS $function$
declare c campaigns; begin
  select * into c from campaigns where id=case when TG_OP='DELETE' then old.campaign_id else new.campaign_id end for update;
  if c.started_at is not null and current_setting('campaign_engine.adding_side',true) is distinct from c.id::text then raise exception 'Started campaign steps are locked'; end if;
  if TG_OP='UPDATE' and (new.campaign_id,new.workspace_id) is distinct from (old.campaign_id,old.workspace_id) then
    raise exception 'Step ownership is immutable';
  end if;
  if TG_OP='DELETE' then return old; end if;
  return new;
end $function$;

-- The order of steps is checked on each side of the tree.
CREATE OR REPLACE FUNCTION campaign_engine.start_m2(p_campaign uuid, p_now timestamp with time zone DEFAULT now())
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'campaign_engine', 'pg_temp'
AS $function$
declare c campaigns; st campaign_steps; ct campaign_contacts; note text; begin
  select * into strict c from campaigns where id=p_campaign for update;
  if c.status<>'draft' or c.started_at is not null then raise exception 'Only drafts can start'; end if;
  if not exists(select 1 from campaign_contacts where campaign_id=c.id) then raise exception 'Campaign needs contacts'; end if;
  if not exists(select 1 from campaign_steps where campaign_id=c.id and type in ('message','invite')) or
    (select count(*) from campaign_steps where campaign_id=c.id and type='invite')>1 or
    (select count(*) from campaign_steps where campaign_id=c.id and type='visit')>1 or
    exists(select 1 from campaign_steps a join campaign_steps b on a.campaign_id=b.campaign_id
      where a.campaign_id=c.id and (a.side is null or b.side is null or a.side=b.side) and ((a.type='message' and b.type in ('visit','invite')) or (a.type='invite' and b.type='visit'))
      and a.position<b.position) then raise exception 'Invalid sequence order'; end if;
  for st in select * from campaign_steps where campaign_id=c.id loop
    note:=render_template(case when st.type='invite' then st.invite_note else st.body end,longest_values(c.id));
    if st.type='invite' and char_length(note)>300 then raise exception 'Invite note exceeds 300 characters'; end if;
    for ct in select * from campaign_contacts where campaign_id=c.id loop
      note := render_template(case when st.type='invite' then st.invite_note else st.body end,to_jsonb(ct));
      if st.type='invite' and (char_length(note)>300 or note ~* '(https?://|www\.|[[:alnum:]-]+\.[[:alpha:]]{2,}([/[:space:]]|$))') then
        raise exception 'Invite note exceeds 300 characters or contains a link';
      end if;
      if st.type='message' and btrim(note)='' then raise exception 'Message cannot be blank'; end if;
    end loop;
  end loop;
  update campaigns set status='running',started_at=p_now where id=c.id;
  update campaign_contacts set next_action_at=p_now,updated_at=p_now where campaign_id=c.id;
end $function$;

-- The first step says whose share of the daily lookups a campaign uses: one that opens with a message
-- keeps the message share even when it can also invite. Every open invitation counts as invitation stock.
CREATE OR REPLACE FUNCTION campaign_engine.lookup_lane(p_campaign uuid, p_now timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'campaign_engine', 'pg_temp'
AS $function$
  with c as (select x.id,x.sender_account_id,
      coalesce((select st.type='invite' from campaign_steps st where st.campaign_id=x.id and st.type<>'visit' order by st.position limit 1),false) invites
    from campaigns x where x.id=p_campaign),
  lanes as (select x.id,x.status,x.started_at,
      coalesce((select st.type='invite' from campaign_steps st where st.campaign_id=x.id and st.type<>'visit' order by st.position limit 1),false) invites
    from campaigns x join c on c.sender_account_id=x.sender_account_id),
  today as (select count(*) total,count(*) filter (where not l.invites) messages
    from campaign_actions a join c on c.sender_account_id=a.sender_account_id
    join lanes l on l.id=a.campaign_id join sender_accounts s on s.id=c.sender_account_id
    where a.type='lookup' and (a.created_at>=(date_trunc('day',p_now at time zone s.timezone) at time zone s.timezone)
      or a.scheduled_for>=(date_trunc('day',p_now at time zone s.timezone) at time zone s.timezone)
        and a.scheduled_for<((date_trunc('day',p_now at time zone s.timezone)+interval '1 day') at time zone s.timezone))),
  stock as (select
      (select count(*) from campaign_actions a join lanes l on l.id=a.campaign_id join c on c.invites=l.invites
        where a.type='lookup' and a.status in ('pending','claimed') and l.status='running' and l.started_at<=p_now)
      +(select count(*) from campaign_contacts x join lanes l on l.id=x.campaign_id join c on c.invites=l.invites or c.invites and x.state='looked_up'
        where l.status='running' and l.started_at<=p_now and not x.paused
        and case when c.invites then x.state='looked_up' else x.state='connected' and x.last_message_at is null end) waiting),
  busy as (select exists(select 1 from campaign_contacts x join lanes l on l.id=x.campaign_id
      where not l.invites and l.status='running' and l.started_at<=p_now and x.state='queued' and not x.paused) messages)
  select s.execution_mode<>'live' or (
    exists(select 1 from campaigns x where x.id=p_campaign and x.started_at<=p_now) and
    today.total<s.daily_invite_limit+s.daily_message_limit
    and case when c.invites
      -- While message-only campaigns have people waiting, invitations keep their own
      -- number plus a few spare for people who turn out to be connected already.
      then stock.waiting<greatest(s.daily_invite_limit,5)
        and (not busy.messages or today.total-today.messages<s.daily_invite_limit+5)
      else stock.waiting<10 and today.messages<s.daily_message_limit end)
  from c join sender_accounts s on s.id=c.sender_account_id,today,stock,busy;
$function$;

-- Each person follows the steps of their side only.
CREATE OR REPLACE FUNCTION campaign_engine.plan_m2(p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'campaign_engine', 'pg_temp'
AS $function$
declare ct campaign_contacts; c campaigns; st campaign_steps; due timestamptz; kind text; step uuid; n int:=0; begin
  -- Recover abandoned dry-run claims. A fresh token fences out the former worker.
  update campaign_actions set status='pending',claimed_at=null,claim_token=null
    where status='claimed' and claimed_at<=p_now-interval '10 minutes';
  for ct in select x.* from campaign_contacts x join campaigns pc on pc.id=x.campaign_id
    where pc.status='running' and not x.paused and x.state not in ('finished','replied','failed','removed','invite_expired')
    and not exists(select 1 from campaign_actions qa where qa.contact_id=x.id and qa.status in ('pending','claimed'))
    and (x.state<>'invite_sent' or coalesce(x.wait_until,x.invite_sent_at+make_interval(days=>coalesce((pc.settings->>'accept_timeout_days')::int,21)))<=p_now)
    and (x.state<>'queued' or pc.id=any(array(select lc.id from campaigns lc where lc.status='running' and lookup_lane(lc.id,p_now))))
    order by (x.state='queued'),case when x.state='queued' then x.priority end,case when x.state='queued' then -x.signal_weight end,x.next_action_at,x.id limit least(greatest(p_limit,1),1000) for update of x skip locked loop
    select * into c from campaigns where id=ct.campaign_id;
    if ct.state='invite_sent' then
      if coalesce(ct.wait_until,ct.invite_sent_at+make_interval(days=>coalesce((c.settings->>'accept_timeout_days')::int,21)))<=p_now then
        update campaign_contacts set state='invite_expired',updated_at=p_now where id=ct.id;
      end if;
      continue;
    end if;
    if exists(select 1 from campaign_actions where contact_id=ct.id and status in ('pending','claimed')) then continue; end if;
    step:=null; due:=ct.next_action_at;
    if ct.state='queued' then
      if not lookup_lane(c.id,p_now) then continue; end if;
      kind:='lookup';
    else
      select * into st from campaign_steps where campaign_id=c.id and position>ct.current_step
        and (side is null or side=coalesce(ct.side,'new'))
        and not (type='invite' and ct.state in ('connected','messaging')) order by position limit 1;
      if st.id is null then
        update campaign_contacts set state='finished',updated_at=p_now where id=ct.id;
        continue;
      end if;
      if st.type='message' and st.side is distinct from 'connected' and ct.state='connected' and ct.invite_sent_at is null and c.settings->>'only_new_connections'='true' then
        update campaign_contacts set state='finished',last_error='Already connected before this campaign',updated_at=p_now where id=ct.id;
        continue;
      end if;
      if st.type='message' and ct.state not in ('connected','messaging') then
        update campaign_contacts set state='failed',last_error='Connection required; sequence has no invitation',updated_at=p_now where id=ct.id;
        continue;
      end if;
      kind:=st.type; step:=st.id;
      if kind='message' then due:=greatest(due,coalesce(ct.last_message_at,ct.connected_at)+make_interval(days=>st.delay_days));
      else due:=due+make_interval(days=>st.delay_days); end if;
    end if;
    insert into campaign_actions(workspace_id,campaign_id,contact_id,sender_account_id,type,step_id,scheduled_for,idempotency_key)
      values(ct.workspace_id,c.id,ct.id,c.sender_account_id,kind,step,next_window(c.sender_account_id,due),
        ct.id::text||':'||coalesce(step::text,'lookup')||':'||kind) on conflict (idempotency_key) do nothing;
    if found then n:=n+1; end if;
  end loop;
  update campaigns pc set status='completed' where pc.status='running' and not pc.settings ? 'radar_source' and exists(select 1 from campaign_contacts where campaign_id=pc.id)
    and not exists(select 1 from campaign_contacts where campaign_id=pc.id and state not in ('finished','replied','failed','removed','invite_expired'));
  return n;
end $function$;

-- LinkedIn's answer to the lookup decides the side, once.
CREATE OR REPLACE FUNCTION public.campaign_engine_complete(p_action uuid, p_token uuid, p_now timestamp with time zone DEFAULT now(), p_result jsonb DEFAULT NULL::jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'campaign_engine', 'pg_temp'
AS $function$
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
      shared_connections=case when live and jsonb_typeof(p_result->'shared_connections')='number'
        then (p_result->>'shared_connections')::int else shared_connections end,
      state=case when distance='FIRST_DEGREE' then 'connected' else 'looked_up' end,
      side=case when distance='FIRST_DEGREE' then 'connected' else 'new' end,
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
end $function$;

CREATE OR REPLACE FUNCTION public.campaign_engine_create_campaign(p_workspace uuid, p_sender uuid, p_name text, p_steps jsonb, p_settings jsonb DEFAULT '{"accept_timeout_days": 21}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'campaign_engine', 'pg_temp'
AS $function$
declare c uuid; begin
  if btrim(coalesce(p_name,''))='' or jsonb_typeof(p_steps)<>'array' or jsonb_array_length(p_steps)=0 then
    raise exception 'A campaign needs a name and steps';
  end if;
  insert into campaigns(workspace_id,sender_account_id,name,settings) values(p_workspace,p_sender,p_name,p_settings) returning id into c;
  insert into campaign_steps(workspace_id,campaign_id,position,type,delay_days,body,invite_note,side)
    select p_workspace,c,(o-1)::int,e->>'type',coalesce((e->>'delay_days')::int,0),coalesce(e->>'body',''),e->>'invite_note',e->>'side'
    from jsonb_array_elements(p_steps) with ordinality x(e,o);
  return c;
end $function$;

CREATE OR REPLACE FUNCTION public.campaign_engine_radar_feed(p_now timestamp with time zone DEFAULT now())
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'campaign_engine', 'pg_temp'
AS $function$
declare c campaigns; mode text; known boolean; n int; total int:=0; begin
  for c in select * from campaigns where status='running' and settings ? 'radar_source' for update skip locked loop
    select execution_mode into mode from sender_accounts where id=c.sender_account_id;
    -- People already connected join only a campaign that has something for them.
    known:=exists(select 1 from campaign_steps where campaign_id=c.id and side='connected');
    if c.settings->>'radar_source'='targets' then
      update campaign_contacts x set priority=grade_priority(t.grade) from public.targets t
        where x.campaign_id=c.id and x.state='queued' and t.owner_key=c.settings->>'radar_owner'
        and t.lead_id=x.radar_prospect_id and x.priority<>grade_priority(t.grade);
      -- Unticked in Radar: held. Ticked again: released. Only our own holds are ever released.
      update campaign_contacts x set paused=not coalesce(t.selected,false),updated_at=p_now,
          last_error=case when coalesce(t.selected,false) then null else 'Not ticked in Radar' end from public.targets t
        where x.campaign_id=c.id and x.state='queued' and t.owner_key=c.settings->>'radar_owner' and t.lead_id=x.radar_prospect_id
        and case when coalesce(t.selected,false) then x.paused and x.last_error='Not ticked in Radar' else not x.paused end;
    end if;
    insert into campaign_contacts(workspace_id,campaign_id,radar_prospect_id,linkedin_public_id,first_name,last_name,company,title,priority,next_action_at)
      select distinct on (r.slug) c.workspace_id,c.id,r.ref,r.slug,r.first_name,r.last_name,r.company,r.title,r.priority,p_now
      from (
        select t.lead_id ref,profile_slug(t.linkedin_url) slug,coalesce(t.first_name,'') first_name,
          coalesce(t.last_name,'') last_name,coalesce(t.company,'') company,coalesce(t.title,'') title,grade_priority(t.grade) priority
          from public.targets t where c.settings->>'radar_source'='targets' and t.owner_key=c.settings->>'radar_owner'
          and t.selected and t.botdog_pushed is null and (known or coalesce(t.connection,'') not in ('1','1st'))
        union all
        select b.urn,profile_slug(b.linkedin_url),split_part(btrim(coalesce(b.name,'')),' ',1),
          btrim(substr(btrim(coalesce(b.name,'')),length(split_part(btrim(coalesce(b.name,'')),' ',1))+1)),coalesce(b.source,''),coalesce(b.title,''),1::smallint
          from public.bridges b where c.settings->>'radar_source'='bridges' and b.owner_key=c.settings->>'radar_owner'
          and b.active and b.botdog_pushed is null and (known or coalesce(b.connection,'') not in ('1','1st'))
      ) r
      where not is_blacklisted(c.workspace_id,r.slug,r.company,r.title) and r.slug is not null and r.slug !~ '[/%[:space:]]' and not exists(select 1 from campaign_contacts x join campaigns xc on xc.id=x.campaign_id
        join sender_accounts xs on xs.id=xc.sender_account_id where x.workspace_id=c.workspace_id
        and lower(x.linkedin_public_id)=r.slug and (x.campaign_id=c.id or (x.state<>'removed' and xs.execution_mode=mode)))
      order by r.slug,r.priority limit 500;
    get diagnostics n=row_count; total:=total+n;
  end loop;
  return total;
end $function$;

-- What the screens read.
CREATE OR REPLACE FUNCTION public.campaign_messages(p_campaign uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'campaign_engine', 'pg_temp'
AS $function$
declare ws uuid:=my_workspace(); c campaigns; h history_campaigns; begin
  select * into c from campaigns where id=p_campaign and workspace_id=ws;
  if c.id is not null then
    return jsonb_build_object('source','campaign',
      'accept_days',coalesce((c.settings->>'accept_timeout_days')::int,21),
      'personalised',(select count(*) from campaign_contacts where campaign_id=c.id and state<>'removed' and step_overrides<>'{}'),
      'steps',coalesce((select jsonb_agg(jsonb_build_object('side',s.side,'type',s.type,'hours',s.delay_days*24,
        'text',coalesce(case when s.type='invite' then s.invite_note else s.body end,'')) order by s.position)
        from campaign_steps s where s.campaign_id=c.id),'[]'::jsonb));
  end if;
  select * into h from history_campaigns where id=p_campaign and workspace_id=ws;
  if h.id is null then raise exception 'Unknown campaign' using errcode='42501'; end if;
  -- steps is null until the sequence has been read once.
  return jsonb_build_object('source','botdog','accept_days',null,'personalised',0,'steps',h.steps);
end $function$;

CREATE OR REPLACE FUNCTION public.campaign_person_messages(p_contact uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'campaign_engine', 'pg_temp'
AS $function$
declare ws uuid:=my_workspace(); ct campaign_contacts; begin
  select * into ct from campaign_contacts where id=p_contact and workspace_id=ws;
  if ct.id is null then raise exception 'Unknown person' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('side',s.side,'type',s.type,'hours',s.delay_days*24,'text',readable_text(ct,s),
    'sent_at',(select max(coalesce(i.resolved_at,i.created_at)) from dispatch_intents i join campaign_actions a on a.id=i.action_id
      where i.contact_id=ct.id and a.step_id=s.id and i.status='sent')) order by s.position)
    from campaign_steps s where s.campaign_id=ct.campaign_id and s.type in ('invite','message')
      and (s.side is null or ct.side is null or s.side=ct.side)),'[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.campaign_engine_preview(p_campaign uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'campaign_engine', 'pg_temp'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('contact_id',ct.id,'linkedin_public_id',ct.linkedin_public_id,
    'name',btrim(ct.first_name||' '||ct.last_name),'company',ct.company,'on_pilot_list',
    exists(select 1 from pilot_allowlist p where p.contact_id=ct.id),'steps',(
      select jsonb_agg(jsonb_build_object('side',st.side,'position',st.position,'type',st.type,'delay_days',st.delay_days,
        'personalised',coalesce(ct.step_overrides->>st.position::text,'')<>'',
        'text',contact_text(ct,st),'characters',char_length(contact_text(ct,st))) order by st.position)
      from campaign_steps st where st.campaign_id=ct.campaign_id and st.type in ('invite','message')
      and (st.side is null or ct.side is null or st.side=ct.side)))
    order by ct.last_name,ct.first_name,ct.id),'[]'::jsonb)
  from campaign_contacts ct where ct.campaign_id=p_campaign;
$function$;

-- Adds the missing side to a campaign that is already written or running. p_main is the side its
-- present steps are for. Nobody already started changes sequence: they stay on the present steps.
-- Queued people are sorted by their lookup. Nothing is sent from here.
create function public.campaign_engine_add_side(p_campaign uuid,p_main text,p_steps jsonb,p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare c campaigns; other text; last int; kept int; waiting int; begin
  -- Sender before campaign, as everywhere else.
  perform 1 from sender_accounts s join campaigns x on x.sender_account_id=s.id where x.id=p_campaign for update of s;
  select * into strict c from campaigns where id=p_campaign for update;
  if p_main is null or p_main not in ('connected','new') then raise exception 'Unknown side'; end if;
  if c.status not in ('draft','running','paused') then raise exception 'This campaign is over'; end if;
  if exists(select 1 from campaign_steps where campaign_id=c.id and side is not null) then
    raise exception 'This campaign already has both sides';
  end if;
  if jsonb_typeof(p_steps) is distinct from 'array' or jsonb_array_length(p_steps)=0 then raise exception 'The new side needs steps'; end if;
  other:=case when p_main='new' then 'connected' else 'new' end;
  if p_main='connected' and exists(select 1 from campaign_steps where campaign_id=c.id and type='invite') then
    raise exception 'The present steps start with an invitation';
  end if;
  if other='new' and p_steps->0->>'type' is distinct from 'invite' then raise exception 'The Not connected side starts with an invitation'; end if;
  if exists(select 1 from jsonb_array_elements(p_steps) with ordinality x(e,o)
      where e->>'type' is distinct from case when other='new' and o=1 then 'invite' else 'message' end) then
    raise exception 'After that, only messages can be added';
  end if;
  perform set_config('campaign_engine.adding_side',c.id::text,true);
  update campaign_steps set side=p_main where campaign_id=c.id and type<>'visit';
  select coalesce(max(position),-1) into last from campaign_steps where campaign_id=c.id;
  insert into campaign_steps(workspace_id,campaign_id,position,type,delay_days,body,invite_note,side)
    select c.workspace_id,c.id,last+o::int,e->>'type',coalesce((e->>'delay_days')::int,0),coalesce(e->>'body',''),
      case when e->>'type'='invite' then coalesce(e->>'invite_note','') end,other
    from jsonb_array_elements(p_steps) with ordinality x(e,o);
  perform set_config('campaign_engine.adding_side','',true);
  update campaign_contacts set side=case when state='looked_up' then 'new' else p_main end
    where campaign_id=c.id and state<>'queued';
  get diagnostics kept=row_count;
  select count(*) into waiting from campaign_contacts where campaign_id=c.id and state='queued';
  return jsonb_build_object('kept',kept,'queued',waiting,'added',jsonb_array_length(p_steps));
end $$;
revoke all on function public.campaign_engine_add_side(uuid,text,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.campaign_engine_add_side(uuid,text,jsonb,timestamptz) to service_role;
