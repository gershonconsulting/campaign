-- Review the messages of a campaign: the sequence as written (engine campaigns and
-- earlier Botdog campaigns) and the text prepared for one person. These are the
-- workspace's own campaign texts; what people answer is still never collected.
alter table campaign_engine.history_campaigns add column steps jsonb check (jsonb_typeof(steps)='array');

create function public.campaign_history_steps(p_workspace uuid,p_campaign uuid,p_steps jsonb) returns void
language sql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
  update history_campaigns set steps=p_steps where workspace_id=p_workspace and id=p_campaign;
$$;

create function public.campaign_messages(p_campaign uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=my_workspace(); c campaigns; h history_campaigns; begin
  select * into c from campaigns where id=p_campaign and workspace_id=ws;
  if c.id is not null then
    return jsonb_build_object('source','campaign',
      'accept_days',coalesce((c.settings->>'accept_timeout_days')::int,21),
      'personalised',(select count(*) from campaign_contacts where campaign_id=c.id and state<>'removed' and step_overrides<>'{}'),
      'steps',coalesce((select jsonb_agg(jsonb_build_object('type',s.type,'hours',s.delay_days*24,
        'text',coalesce(case when s.type='invite' then s.invite_note else s.body end,'')) order by s.position)
        from campaign_steps s where s.campaign_id=c.id),'[]'::jsonb));
  end if;
  select * into h from history_campaigns where id=p_campaign and workspace_id=ws;
  if h.id is null then raise exception 'Unknown campaign' using errcode='42501'; end if;
  -- steps is null until the sequence has been read once.
  return jsonb_build_object('source','botdog','accept_days',null,'personalised',0,'steps',h.steps);
end $$;

-- A missing name must not hide the rest of the sequence: show the text as written.
create function campaign_engine.readable_text(p_contact campaign_engine.campaign_contacts,
  p_step campaign_engine.campaign_steps) returns text language plpgsql stable
set search_path=pg_catalog,campaign_engine,pg_temp as $$ begin
  return contact_text(p_contact,p_step);
exception when others then
  return coalesce(nullif(p_contact.step_overrides->>p_step.position::text,''),
    case when p_step.type='invite' then p_step.invite_note else p_step.body end,'');
end $$;

-- What one person receives at every step, and when it was sent.
create function public.campaign_person_messages(p_contact uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=my_workspace(); ct campaign_contacts; begin
  select * into ct from campaign_contacts where id=p_contact and workspace_id=ws;
  if ct.id is null then raise exception 'Unknown person' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('type',s.type,'hours',s.delay_days*24,'text',readable_text(ct,s),
    'sent_at',(select max(coalesce(i.resolved_at,i.created_at)) from dispatch_intents i join campaign_actions a on a.id=i.action_id
      where i.contact_id=ct.id and a.step_id=s.id and i.status='sent')) order by s.position)
    from campaign_steps s where s.campaign_id=ct.campaign_id and s.type in ('invite','message')),'[]'::jsonb);
end $$;

revoke all on function campaign_engine.readable_text(campaign_engine.campaign_contacts,campaign_engine.campaign_steps) from public,anon,authenticated;
revoke all on function public.campaign_history_steps(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.campaign_history_steps(uuid,uuid,jsonb) to service_role;
revoke all on function public.campaign_messages(uuid),public.campaign_person_messages(uuid) from public,anon;
grant execute on function public.campaign_messages(uuid),public.campaign_person_messages(uuid) to authenticated,service_role;
