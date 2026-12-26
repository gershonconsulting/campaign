-- Live engine view for the app: one read-only function a signed-in workspace
-- member can call. It returns the real campaigns, senders and today's counters
-- of the caller's own workspace. No table is created or changed, and no
-- prospect names or message texts leave the database through it.
create function public.campaign_engine_live() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid;
begin
  select m.workspace_id into ws from public.campaign_members m where m.user_id=auth.uid();
  if ws is null then
    raise exception 'No Campaign workspace membership. Ask an administrator to provision access.' using errcode='42501';
  end if;
  return jsonb_build_object(
    'generated_at',now(),
    'engine',(select jsonb_build_object('sending_enabled',sending_enabled,'pilot_mode',pilot_mode)
      from engine_settings where id='global'),
    'senders',coalesce((
      select jsonb_agg(jsonb_build_object('id',s.id,'label',s.label,'timezone',s.timezone,
        'working_days',s.working_days,'hours_start',to_char(s.working_hours_start,'HH24:MI'),
        'hours_end',to_char(s.working_hours_end,'HH24:MI'),
        'invite_limit',s.daily_invite_limit,'message_limit',s.daily_message_limit,
        'status',s.status,'paused_reason',s.paused_reason,'mode',s.execution_mode,
        'invites_today',coalesce(k.invites_sent,0),'messages_today',coalesce(k.messages_sent,0)) order by s.label)
      from sender_accounts s left join sender_daily_counters k on k.sender_account_id=s.id
        and k.execution_mode=s.execution_mode and k.date=(now() at time zone s.timezone)::date
      where s.workspace_id=ws),'[]'::jsonb),
    'campaigns',coalesce((
      select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'status',c.status,'started_at',c.started_at,
        'sender',(select label from sender_accounts s where s.id=c.sender_account_id),
        'contacts',(select count(*) from campaign_contacts x where x.campaign_id=c.id and x.state<>'removed'),
        'finished',(select count(*) from campaign_contacts x where x.campaign_id=c.id and x.state='finished'),
        'failed',(select count(*) from campaign_contacts x where x.campaign_id=c.id and x.state in ('failed','invite_expired')),
        'replied',(select count(*) from campaign_contacts x where x.campaign_id=c.id and x.state='replied'),
        'invites_sent',(select count(*) from dispatch_intents i join campaign_contacts x on x.id=i.contact_id
          where x.campaign_id=c.id and i.type='invite' and i.status='sent'),
        'messages_sent',(select count(*) from dispatch_intents i join campaign_contacts x on x.id=i.contact_id
          where x.campaign_id=c.id and i.type<>'invite' and i.status='sent'),
        'refused',(select count(*) from dispatch_intents i join campaign_contacts x on x.id=i.contact_id
          where x.campaign_id=c.id and i.status='not_sent'),
        'pending',(select count(*) from campaign_actions a where a.campaign_id=c.id and a.status in ('pending','claimed')),
        'next_at',(select min(a.scheduled_for) from campaign_actions a where a.campaign_id=c.id and a.status='pending'),
        'last_error',(select a.error from campaign_actions a where a.campaign_id=c.id and a.error is not null
          and a.status in ('pending','claimed','failed') order by a.scheduled_for desc limit 1))
        order by array_position(array['running','paused','draft','completed'],c.status),c.started_at desc nulls last)
      from campaigns c where c.workspace_id=ws and c.status<>'archived'),'[]'::jsonb));
end $$;

revoke all on function public.campaign_engine_live() from public,anon;
grant execute on function public.campaign_engine_live() to authenticated,service_role;
