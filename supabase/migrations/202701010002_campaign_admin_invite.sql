-- Invitations from the Admin page (Olivier, 2027-01-01: "Missing the Send an invitation option", "Don't
-- just display things, always offer an option to click on something to do something").
-- Same door as the Admin page: every function refuses anyone who is not in platform_admins.
alter table public.campaign_team add column invite_sent_at timestamptz;

create function campaign_engine.admin_only() returns void language plpgsql stable security definer
set search_path=pg_catalog,pg_temp as $$ begin
  if not public.campaign_is_admin() then
    raise exception 'This page is for the platform administrator only.' using errcode='42501';
  end if;
end $$;
revoke all on function campaign_engine.admin_only() from public,anon,authenticated;

-- As in 202701010001, plus the invitation of each person who has not signed in (its id, never its code),
-- and which account is the administrator's own.
create or replace function public.campaign_admin_accounts() returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,campaign_engine,pg_temp as $$
begin
  if not public.campaign_is_admin() then
    raise exception 'This page is for the platform administrator only.' using errcode='42501';
  end if;
  return (with c as (
    select id,workspace_id,app_campaign_id,
      case when status='running' and started_at>now() then 'scheduled' else status end status
      from campaigns where not hidden and status<>'archived'
  ), draft as (
    -- Written in the app and never started on the sending engine.
    select w.id workspace_id,x->>'id' id,lower(coalesce(x->>'status','draft')) status
      from public.campaign_workspaces w,
        jsonb_array_elements(case when jsonb_typeof(w.data->'campaigns')='array' then w.data->'campaigns' else '[]'::jsonb end) x
      where lower(coalesce(x->>'status','draft'))<>'archived'
        and not exists(select 1 from campaigns e where e.workspace_id=w.id and e.app_campaign_id=x->>'id')
  ), every as (
    select workspace_id,status from c union all select workspace_id,status from draft
  ), people as (
    select ct.workspace_id,count(*) filter (where ct.state<>'removed') contacts,
      count(*) filter (where ct.invite_sent_at is not null and ct.connected_at>=ct.invite_sent_at and exists(
        select 1 from dispatch_intents i where i.contact_id=ct.id and i.type='invite' and i.status='sent')) accepted,
      count(*) filter (where exists(select 1 from inbox_messages m where m.contact_id=ct.id and m.direction='in')) replies
      from campaign_contacts ct join c on c.id=ct.campaign_id group by 1
  ), waiting as (
    select d.workspace_id,count(*) contacts from draft d join public.campaign_workspaces w on w.id=d.workspace_id,
      jsonb_array_elements(case when jsonb_typeof(w.data->'enrollments')='array' then w.data->'enrollments' else '[]'::jsonb end) e
      where e->>'campaignId'=d.id and e->>'state' is distinct from 'skipped' group by 1
  ), sent as (
    select ct.workspace_id,count(*) filter (where i.type='invite') invites,
      count(*) filter (where i.type<>'invite') messages,max(coalesce(i.resolved_at,i.created_at)) last_at
      from dispatch_intents i join campaign_contacts ct on ct.id=i.contact_id join c on c.id=ct.campaign_id
      where i.status='sent' group by 1
  ), logins as (
    -- Signed in at least once: full members, and helpers who only see follow-ups.
    select m.workspace_id,m.user_id,m.role from public.campaign_members m
    union all select t.workspace_id,t.user_id,t.role from public.campaign_team t where t.user_id is not null
      and not exists(select 1 from public.campaign_members m where m.user_id=t.user_id)
  ), users as (
    select l.workspace_id,coalesce(t.name,nullif(u.raw_user_meta_data->>'name',''),u.email) name,
      coalesce(u.email,t.email) email,null::uuid invitation,null::timestamptz invite_sent_at,t.linkedin_url,l.role,t.invited_at,t.joined_at,u.last_sign_in_at,
      greatest(u.last_sign_in_at,(select max(s.refreshed_at) at time zone 'UTC' from auth.sessions s where s.user_id=u.id)) last_seen_at,
      true signed_in
      from logins l left join auth.users u on u.id=l.user_id
      left join public.campaign_team t on t.user_id=l.user_id and t.workspace_id=l.workspace_id
    union all
    select workspace_id,name,email,id,invite_sent_at,linkedin_url,case role when 'full' then 'admin' else role end,
      invited_at,null,null,null,false from public.campaign_team where user_id is null
    union all
    -- Access given by LinkedIn email, not used yet. Only the email is known.
    select l.workspace_id,null,l.linkedin_email,null,null,null,l.role,l.created_at,null,null,null,false
      from public.campaign_login_access l where l.claimed_at is null and not exists(select 1 from public.campaign_team t
        where t.workspace_id=l.workspace_id and lower(t.email)=lower(l.linkedin_email))
  )
  select jsonb_build_object('generated_at',now(),'accounts',coalesce(jsonb_agg(jsonb_build_object(
    'id',w.id,'name',w.name,
    'mine',exists(select 1 from public.campaign_members m where m.workspace_id=w.id and m.user_id=auth.uid()),
    'stopped',coalesce(w.data->'settings'->>'killSwitch','false')='true',
    'users',coalesce((select jsonb_agg(to_jsonb(u)-'workspace_id' order by u.signed_in desc,u.name nulls last,u.email) from users u where u.workspace_id=w.id),'[]'::jsonb),
    'linkedin',coalesce((select jsonb_agg(jsonb_build_object('name',s.label,'health',s.health,'status',s.status) order by s.label)
      from sender_accounts s where s.workspace_id=w.id),'[]'::jsonb),
    'campaigns',(select jsonb_build_object('total',count(*),'running',count(*) filter (where status='running'),
      'scheduled',count(*) filter (where status='scheduled'),'draft',count(*) filter (where status='draft'),
      'paused',count(*) filter (where status='paused'),'completed',count(*) filter (where status='completed'))
      from every where every.workspace_id=w.id),
    'contacts',coalesce(p.contacts,0)+coalesce(q.contacts,0),
    'invites',coalesce(s.invites,0),'accepted',coalesce(p.accepted,0),
    'messages',coalesce(s.messages,0),'replies',coalesce(p.replies,0),'last_at',s.last_at
    ) order by w.name),'[]'::jsonb))
    from public.campaign_workspaces w left join people p on p.workspace_id=w.id
      left join waiting q on q.workspace_id=w.id left join sent s on s.workspace_id=w.id);
end $$;

create function campaign_engine.invite_email(p_email text) returns text language plpgsql immutable
set search_path=pg_catalog,pg_temp as $$ declare mail text:=lower(btrim(coalesce(p_email,''))); begin
  if mail !~ '^[^\s@,;"''<>]+@[^\s@,;"''<>]+\.[a-z]{2,}$' then raise exception 'Enter a valid email address.'; end if;
  return mail;
end $$;
revoke all on function campaign_engine.invite_email(text) from public,anon,authenticated;

-- One account's campaigns with their messages, as on the Campaigns page: no hidden ones.
create function public.campaign_admin_campaigns(p_workspace uuid) returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,campaign_engine,pg_temp as $$ begin
  perform admin_only();
  return (with sent as (
    select ct.campaign_id,count(*) filter (where i.type='invite') invites,count(*) filter (where i.type<>'invite') messages
      from dispatch_intents i join campaign_contacts ct on ct.id=i.contact_id
      where ct.workspace_id=p_workspace and i.status='sent' group by 1
  ), people as (
    select ct.campaign_id,count(*) filter (where ct.state<>'removed') contacts,
      count(*) filter (where exists(select 1 from inbox_messages m where m.contact_id=ct.id and m.direction='in')) replies
      from campaign_contacts ct where ct.workspace_id=p_workspace group by 1
  ), rows as (
    select c.id::text id,true engine,c.name,
      case when c.status='running' and c.started_at>now() then 'scheduled' else c.status end status,
      coalesce(p.contacts,0) contacts,coalesce(s.invites,0) invites,coalesce(s.messages,0) messages,coalesce(p.replies,0) replies,
      coalesce((select jsonb_agg(jsonb_build_object('type',x.type,'text',coalesce(case when x.type='invite' then x.invite_note else x.body end,''))
        order by x.position) from campaign_steps x where x.campaign_id=c.id and x.type in ('invite','message')),'[]'::jsonb) steps
      from campaigns c left join sent s on s.campaign_id=c.id left join people p on p.campaign_id=c.id
      where c.workspace_id=p_workspace and not c.hidden and c.status<>'archived'
    union all
    select x->>'id',false,x->>'name',lower(coalesce(x->>'status','draft')),
      (select count(*) from jsonb_array_elements(case when jsonb_typeof(w.data->'enrollments')='array' then w.data->'enrollments' else '[]'::jsonb end) e
        where e->>'campaignId'=x->>'id' and e->>'state' is distinct from 'skipped'),0,0,0,
      coalesce((select jsonb_agg(jsonb_build_object('type',s->>'type','text',coalesce(s->>'body','')) order by n)
        from jsonb_array_elements(case when jsonb_typeof(x->'steps')='array' then x->'steps' else '[]'::jsonb end) with ordinality q(s,n)
        where s->>'type' in ('invite','message')),'[]'::jsonb)
      from public.campaign_workspaces w,
        jsonb_array_elements(case when jsonb_typeof(w.data->'campaigns')='array' then w.data->'campaigns' else '[]'::jsonb end) x
      where w.id=p_workspace and lower(coalesce(x->>'status','draft'))<>'archived'
        and not exists(select 1 from campaigns e where e.workspace_id=w.id and e.app_campaign_id=x->>'id')
  )
  select coalesce(jsonb_agg(to_jsonb(r) order by nullif(substring(r.name from '^[0-9]+'),'')::numeric nulls last,r.name),'[]'::jsonb) from rows r);
end $$;

-- Gives a new person access to an account, or to a new account. Sends nothing by itself.
create function public.campaign_admin_invite(p_workspace uuid,p_account text,p_name text,p_linkedin text,p_email text,p_role text)
returns uuid language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=p_workspace; slug text; mail text:=campaign_engine.invite_email(p_email); new_id uuid; begin
  perform admin_only();
  slug:=(regexp_match(btrim(coalesce(p_linkedin,'')),'^(?:https?://)?(?:[a-z]{2,3}\.)?linkedin\.com/in/([^/?#\s]+)/?(?:[?#].*)?$','i'))[1];
  if btrim(coalesce(p_name,''))='' then raise exception 'Enter their name.'; end if;
  if slug is null then raise exception 'Enter their LinkedIn profile link (linkedin.com/in/...).'; end if;
  if p_role is null or p_role not in ('full','followup') then raise exception 'Pick an access level.'; end if;
  if ws is null then
    if btrim(coalesce(p_account,''))='' then raise exception 'Enter the name of the new account.'; end if;
    if exists(select 1 from public.campaign_workspaces where lower(name)=lower(btrim(p_account))) then
      raise exception 'An account with this name exists already. Pick it in the list.'; end if;
    ws:=public.campaign_engine_create_workspace(left(btrim(p_account),120));
  end if;
  perform 1 from public.campaign_workspaces where id=ws for update;
  if not found then raise exception 'This account no longer exists.'; end if;
  if (select count(*) from public.campaign_team where workspace_id=ws)>=10 then raise exception 'Limit reached (10 people).'; end if;
  insert into public.campaign_team(workspace_id,name,linkedin_url,email,role,invited_by)
    values(ws,left(btrim(p_name),120),'https://www.linkedin.com/in/'||lower(slug),mail,p_role,auth.uid())
    on conflict (workspace_id,linkedin_url) do nothing returning id into new_id;
  if new_id is null then raise exception 'This LinkedIn profile already has access.'; end if;
  insert into public.campaign_audit(workspace_id,actor_id,event) values(ws,auth.uid(),'admin invite '||new_id||' '||p_role);
  return new_id;
end $$;

-- The invitation of one person who has not signed in, with its personal code. Administrator only.
create function public.campaign_admin_invitation(p_id uuid) returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,campaign_engine,pg_temp as $$ begin
  perform admin_only();
  return (select jsonb_build_object('id',t.id,'name',t.name,'email',t.email,'role',t.role,'account',w.name,'token',t.token,
    'sent_at',t.invite_sent_at) from public.campaign_team t join public.campaign_workspaces w on w.id=t.workspace_id
    where t.id=p_id and t.user_id is null);
end $$;

create function public.campaign_admin_invitation_email(p_id uuid,p_email text) returns void language plpgsql security definer
set search_path=pg_catalog,campaign_engine,pg_temp as $$ declare mail text:=campaign_engine.invite_email(p_email); begin
  perform admin_only();
  update public.campaign_team set email=mail where id=p_id and user_id is null;
  if not found then raise exception 'This person has already signed in.'; end if;
end $$;

-- Called once the email provider has accepted the invitation.
create function public.campaign_admin_invitation_sent(p_id uuid) returns void language plpgsql security definer
set search_path=pg_catalog,campaign_engine,pg_temp as $$ declare ws uuid; begin
  perform admin_only();
  update public.campaign_team set invite_sent_at=now() where id=p_id returning workspace_id into ws;
  if ws is not null then
    insert into public.campaign_audit(workspace_id,actor_id,event) values(ws,auth.uid(),'admin invitation sent '||p_id);
  end if;
end $$;

revoke all on function public.campaign_admin_campaigns(uuid),public.campaign_admin_invite(uuid,text,text,text,text,text),
  public.campaign_admin_invitation(uuid),public.campaign_admin_invitation_email(uuid,text),public.campaign_admin_invitation_sent(uuid) from public,anon,authenticated;
grant execute on function public.campaign_admin_campaigns(uuid),public.campaign_admin_invite(uuid,text,text,text,text,text),
  public.campaign_admin_invitation(uuid),public.campaign_admin_invitation_email(uuid,text),public.campaign_admin_invitation_sent(uuid) to authenticated;
