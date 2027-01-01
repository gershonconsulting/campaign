-- A campaign scheduled for a later date must not reserve lookups before it starts:
-- each day it would take a full share from the campaigns already running, then
-- release them all on its first day. Lookups due today count for today, whenever
-- they were planned.
create or replace function campaign_engine.lookup_lane(p_campaign uuid,p_now timestamptz) returns boolean
language sql stable set search_path=pg_catalog,campaign_engine,pg_temp as $$
  with c as (select x.id,x.sender_account_id,
      exists(select 1 from campaign_steps st where st.campaign_id=x.id and st.type='invite') invites
    from campaigns x where x.id=p_campaign),
  lanes as (select x.id,x.status,x.started_at,
      exists(select 1 from campaign_steps st where st.campaign_id=x.id and st.type='invite') invites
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
      +(select count(*) from campaign_contacts x join lanes l on l.id=x.campaign_id join c on c.invites=l.invites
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
$$;
