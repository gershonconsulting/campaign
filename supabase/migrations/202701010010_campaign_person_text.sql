-- Change the text of one person, from the campaign page, as long as it has not gone out.
-- Nothing is sent, resumed or rescheduled here: only the text changes.

create function campaign_engine.text_open(p_contact campaign_engine.campaign_contacts,
  p_step campaign_engine.campaign_steps) returns boolean language sql stable
set search_path=pg_catalog,campaign_engine,pg_temp as $$
  select p_step.campaign_id=p_contact.campaign_id and p_step.position>p_contact.current_step
    and case p_step.type when 'invite' then p_contact.state in ('queued','looked_up')
      when 'message' then p_contact.state not in ('finished','replied','failed','removed','invite_expired')
      else false end
    -- Being sent, sent, or perhaps sent: too late. 'not_sent' will be tried again.
    and not exists(select 1 from dispatch_intents i join campaign_actions a on a.id=i.action_id
      where i.contact_id=p_contact.id and a.step_id=p_step.id and i.status<>'not_sent');
$$;

-- As before, plus the step's position and whether its text can still change.
create or replace function public.campaign_person_messages(p_contact uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=my_workspace(); ct campaign_contacts; begin
  select * into ct from campaign_contacts where id=p_contact and workspace_id=ws;
  if ct.id is null then raise exception 'Unknown person' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('type',s.type,'hours',s.delay_days*24,'text',readable_text(ct,s),
    'position',s.position,'editable',text_open(ct,s),
    'sent_at',(select max(coalesce(i.resolved_at,i.created_at)) from dispatch_intents i join campaign_actions a on a.id=i.action_id
      where i.contact_id=ct.id and a.step_id=s.id and i.status='sent')) order by s.position)
    from campaign_steps s where s.campaign_id=ct.campaign_id and s.type in ('invite','message')),'[]'::jsonb);
end $$;

create function public.campaign_person_text(p_contact uuid,p_position int,p_text text) returns void
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=my_workspace(); ct campaign_contacts; st campaign_steps; t text:=btrim(coalesce(p_text,''),E' \n\r\t'); begin
  -- The sender locks the same row before it reads the text: an edit lands fully before or is refused.
  select * into ct from campaign_contacts where id=p_contact and workspace_id=ws for update;
  if ct.id is null then raise exception 'Unknown person' using errcode='42501'; end if;
  select * into st from campaign_steps where campaign_id=ct.campaign_id and position=p_position;
  if st.id is null or not text_open(ct,st) then
    raise exception 'This message can no longer be changed: it was sent, or nothing more goes to this person.'; end if;
  if t='' then raise exception 'Write a text first.'; end if;
  if char_length(t)>8000 then raise exception 'This text is too long: 8,000 characters at most.'; end if;
  -- The text is final: a leftover variable would stop the send.
  if t ~ '\{\{|\}\}' then raise exception 'Write the real words instead of {{variables}}: this text is for one person.'; end if;
  if st.type='invite' and invalid_invite(t) then
    raise exception 'An invitation note has at most 300 characters and no link.'; end if;
  update campaign_contacts set step_overrides=step_overrides||jsonb_build_object(st.position::text,t),updated_at=now() where id=ct.id;
end $$;

revoke all on function campaign_engine.text_open(campaign_engine.campaign_contacts,campaign_engine.campaign_steps) from public,anon,authenticated;
revoke all on function public.campaign_person_text(uuid,int,text) from public,anon;
grant execute on function public.campaign_person_text(uuid,int,text) to authenticated,service_role;
