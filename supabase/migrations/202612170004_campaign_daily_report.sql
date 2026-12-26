-- Daily campaign report: one read-only function that returns every number the
-- report shows, for one New York calendar day. No table is created or changed.
create function public.campaign_engine_report(p_day date default null) returns jsonb
language sql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
with w as (
  select d,(d::timestamp at time zone 'America/New_York') t0,
    ((d+1)::timestamp at time zone 'America/New_York') t1,
    ((d-6)::timestamp at time zone 'America/New_York') w0
  from (select coalesce(p_day,(now() at time zone 'America/New_York')::date) d) p
), sent as (
  select i.id,i.type,i.status,i.refusal,i.contact_id,coalesce(i.resolved_at,i.created_at) ts,
    c.campaign_id,trim(concat_ws(' ',c.first_name,c.last_name)) person,c.company
  from dispatch_intents i join campaign_contacts c on c.id=i.contact_id
), acc as ( -- an invitation that was accepted (people already connected do not count)
  select id,campaign_id,connected_at ts from campaign_contacts
  where invite_sent_at is not null and connected_at is not null and connected_at>=invite_sent_at
), rep as ( -- first inbound message per contact
  select m.contact_id,c.campaign_id,min(m.sent_at) ts
  from inbox_messages m join campaign_contacts c on c.id=m.contact_id where m.direction='in' group by 1,2
), span as (
  select k.name,k.a,k.b from w,lateral (values ('today',w.t0,w.t1),('week',w.w0,w.t1),
    ('total','-infinity'::timestamptz,w.t1)) k(name,a,b)
), kpi as (
  select jsonb_object_agg(s.name,jsonb_build_object(
    'invites',(select count(*) from sent where type='invite' and status='sent' and ts>=s.a and ts<s.b),
    'messages',(select count(*) from sent where type<>'invite' and status='sent' and ts>=s.a and ts<s.b),
    'accepted',(select count(*) from acc where ts>=s.a and ts<s.b),
    'replies',(select count(*) from rep where ts>=s.a and ts<s.b),
    'refused',(select count(*) from sent where status='not_sent' and ts>=s.a and ts<s.b),
    'ambiguous',(select count(*) from sent where status in ('ambiguous','intent') and ts>=s.a and ts<s.b),
    'contacted',(select count(distinct contact_id) from sent where status='sent' and ts>=s.a and ts<s.b))) v
  from span s
), trend as (
  select jsonb_agg(jsonb_build_object('date',g.day::date,
    'invites',(select count(*) from sent where type='invite' and status='sent' and (ts at time zone 'America/New_York')::date=g.day::date),
    'messages',(select count(*) from sent where type<>'invite' and status='sent' and (ts at time zone 'America/New_York')::date=g.day::date),
    'accepted',(select count(*) from acc where (ts at time zone 'America/New_York')::date=g.day::date),
    'replies',(select count(*) from rep where (ts at time zone 'America/New_York')::date=g.day::date)) order by g.day) v
  from w,generate_series(w.d-6,w.d,interval '1 day') g(day)
), camp as (
  select jsonb_agg(jsonb_build_object('name',c.name,'status',c.status,'started_at',c.started_at,
    'contacts',(select count(*) from campaign_contacts x where x.campaign_id=c.id and x.state<>'removed'),
    'waiting',(select count(*) from campaign_contacts x where x.campaign_id=c.id and x.state in ('queued','looked_up','connected')
      and x.invite_sent_at is null and x.last_message_at is null),
    'invited',(select count(*) from campaign_contacts x where x.campaign_id=c.id and x.invite_sent_at is not null),
    'accepted',(select count(*) from acc where acc.campaign_id=c.id),
    'messaged',(select count(*) from campaign_contacts x where x.campaign_id=c.id and x.last_message_at is not null),
    'replied',(select count(*) from campaign_contacts x where x.campaign_id=c.id
      and (x.state='replied' or exists(select 1 from rep where rep.contact_id=x.id))),
    'finished',(select count(*) from campaign_contacts x where x.campaign_id=c.id and x.state='finished'),
    'failed',(select count(*) from campaign_contacts x where x.campaign_id=c.id and x.state in ('failed','invite_expired')),
    'sent_today',(select count(*) from sent,w where sent.campaign_id=c.id and status='sent' and ts>=w.t0 and ts<w.t1),
    'pending',(select count(*) from campaign_actions a where a.campaign_id=c.id and a.status in ('pending','claimed')),
    'next_at',(select min(a.scheduled_for) from campaign_actions a where a.campaign_id=c.id and a.status='pending'))
    order by array_position(array['running','paused','draft','completed'],c.status),c.started_at) v
  from campaigns c where c.status<>'archived'
), act as (
  select jsonb_agg(jsonb_build_object('at',ts,'type',type,'status',status,'person',person,'company',company,
    'campaign',(select name from campaigns where id=sent.campaign_id),
    'reason',coalesce(refusal->>'code',refusal->>'detail')) order by ts) v
  from sent,w where ts>=w.t0 and ts<w.t1
), q as (
  select jsonb_build_object('pending',count(*),
    'overdue',count(*) filter (where a.scheduled_for<now()-interval '30 minutes'),
    'next_at',min(a.scheduled_for)) v
  from campaign_actions a join campaigns c on c.id=a.campaign_id
  where c.status='running' and a.status in ('pending','claimed')
), err as (
  select jsonb_agg(jsonb_build_object('person',trim(concat_ws(' ',c.first_name,c.last_name)),'type',a.type,
    'error',a.error,'campaign',(select name from campaigns where id=a.campaign_id))) v
  from (select * from campaign_actions where error is not null and status in ('pending','claimed','failed')
    order by scheduled_for desc limit 8) a join campaign_contacts c on c.id=a.contact_id
), snd as (
  select jsonb_agg(jsonb_build_object('label',s.label,'status',s.status,'paused_reason',s.paused_reason,
    'invite_limit',s.daily_invite_limit,'message_limit',s.daily_message_limit,
    'invites_today',coalesce(k.invites_sent,0),'messages_today',coalesce(k.messages_sent,0))) v
  from sender_accounts s cross join w left join sender_daily_counters k
    on k.sender_account_id=s.id and k.date=w.d and k.execution_mode='live'
  where s.execution_mode='live'
)
select jsonb_build_object('day',w.d,'timezone','America/New_York','generated_at',now(),
  'engine',(select jsonb_build_object('sending_enabled',sending_enabled,'pilot_mode',pilot_mode,
    'allowlist',(select count(*) from pilot_allowlist)) from engine_settings where id='global'),
  'kpi',(select v from kpi),'trend',(select v from trend),
  'campaigns',coalesce((select v from camp),'[]'::jsonb),
  'activity',coalesce((select v from act),'[]'::jsonb),
  'queue',(select v from q),'errors',coalesce((select v from err),'[]'::jsonb),
  'senders',coalesce((select v from snd),'[]'::jsonb))
from w;
$$;

revoke all on function public.campaign_engine_report(date) from public,anon,authenticated;
grant execute on function public.campaign_engine_report(date) to service_role;
