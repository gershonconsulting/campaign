-- Real numbers for Overview and Reports, and sending limits that apply when saved.
-- Additive: one read-only function for signed-in members and one sync trigger.
create function public.campaign_engine_activity(p_days int default 90) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid; since timestamptz:=now()-make_interval(days=>least(greatest(coalesce(p_days,90),1),366)); begin
  select workspace_id into ws from public.campaign_members where user_id=auth.uid();
  if ws is null then raise exception 'No Campaign workspace membership.' using errcode='42501'; end if;
  return jsonb_build_object(
    'campaigns',coalesce((select jsonb_agg(jsonb_build_object('id',coalesce(c.app_campaign_id,c.id::text),'in_app',c.app_campaign_id is not null,
        'name',c.name,'status',initcap(c.status),'started_at',c.started_at,
        'contacts',(select count(*) from campaign_contacts x where x.campaign_id=c.id and x.state<>'removed'),
        'open',(select count(*) from campaign_contacts x where x.campaign_id=c.id and c.status='running'
          and x.state not in ('finished','replied','failed','removed','invite_expired'))) order by c.started_at desc nulls last)
      from campaigns c where c.workspace_id=ws),'[]'::jsonb),
    'activity',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'campaign',coalesce(c.app_campaign_id,c.id::text),
        'type',a.type,'at',a.at,'name',btrim(ct.first_name||' '||ct.last_name)) order by a.at desc)
      from (select * from (
          select d.id::text id,d.contact_id,case d.type when 'invite' then 'invitation.sent' else 'message.sent' end type,d.created_at at
            from dispatch_intents d where d.workspace_id=ws and d.status='sent' and d.created_at>=since
          union all
          select e.id::text,e.contact_id,case e.type when 'accepted' then 'invitation.accepted' else 'reply.received' end,e.created_at
            from campaign_events e where e.workspace_id=ws and e.type in ('accepted','replied') and e.created_at>=since) u
        order by u.at desc limit 10000) a
      join campaign_contacts ct on ct.id=a.contact_id join campaigns c on c.id=ct.campaign_id),'[]'::jsonb));
end $$;
revoke all on function public.campaign_engine_activity(int) from public,anon;
grant execute on function public.campaign_engine_activity(int) to authenticated,service_role;

-- Daily limits saved in the app reach the engine at once. Runs only for a sender
-- whose limits were actually changed, and never exceeds the engine's own ceilings.
create function campaign_engine.sync_limits() returns trigger language plpgsql security definer
set search_path=pg_catalog,campaign_engine,pg_temp as $$ begin
  update sender_accounts s set
    daily_invite_limit=least(greatest((n->'limits'->>'invite')::int,1),25),
    daily_message_limit=least(greatest((n->'limits'->>'message')::int,1),80)
  from jsonb_array_elements(new.data->'senders') n
  where s.workspace_id=new.id and s.execution_mode='live' and s.unipile_account_id=n->>'providerId'
    and exists(select 1 from jsonb_array_elements(old.data->'senders') o where o->>'id'=n->>'id' and o->'limits' is distinct from n->'limits')
    and n->'limits' ? 'invite' and n->'limits' ? 'message';
  return new;
end $$;
revoke all on function campaign_engine.sync_limits() from public,anon,authenticated;
create trigger campaign_sync_limits after update of data on public.campaign_workspaces
  for each row when (old.data->'senders' is distinct from new.data->'senders') execute function campaign_engine.sync_limits();
