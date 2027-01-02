-- Team access: the owner lets someone else work the follow-ups, as in Radar.
-- Two levels:
--   full     - a workspace administrator (row in campaign_members, as before)
--   followup - Follow-ups only. Deliberately NOT a campaign_members row: every
--              existing function and policy refuses this person by default, and only
--              the follow-up functions below let them in.
-- Additive: no existing row changes.
create table public.campaign_team (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.campaign_workspaces(id) on delete cascade,
  name text not null check (name<>'' and length(name)<=120),
  linkedin_url text not null,
  email text check (email=lower(btrim(email)) and email like '%_@_%'),
  role text not null check (role in ('full','followup')),
  token text not null unique default replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),
  user_id uuid unique references auth.users(id) on delete set null,
  joined_as text,
  invited_by uuid,
  invited_at timestamptz not null default now(),
  joined_at timestamptz,
  unique (workspace_id,linkedin_url)
);
alter table public.campaign_team enable row level security;
revoke all on public.campaign_team from public,anon,authenticated;
grant all on public.campaign_team to service_role;

-- Who may see follow-ups: workspace members, and people given follow-up access.
create function campaign_engine.followup_workspace(p_user uuid default auth.uid()) returns uuid
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$ declare ws uuid; begin
  select workspace_id into ws from public.campaign_members where user_id=p_user;
  if ws is null then select workspace_id into ws from public.campaign_team
    where user_id=p_user and role='followup'; end if;
  if ws is null then raise exception 'You no longer have access to these follow-ups.' using errcode='42501'; end if;
  return ws;
end $$;
do $$ declare f regprocedure; src text; begin
  foreach f in array array['public.campaign_followups()'::regprocedure,
      'public.campaign_followup_done(text,text[],boolean)'::regprocedure] loop
    src:=pg_get_functiondef(f);
    if strpos(src,'my_workspace()')=0 then raise exception 'Unexpected definition of %',f; end if;
    execute replace(src,'my_workspace()','followup_workspace()');
  end loop;
end $$;

create or replace function public.campaign_me() returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('workspace',w.name,'role',x.role) from (
    select workspace_id,role,1 n from public.campaign_members where user_id=auth.uid()
    union all select workspace_id,role,2 from public.campaign_team where user_id=auth.uid() and role='followup'
    order by n limit 1) x join public.campaign_workspaces w on w.id=x.workspace_id;
$$;

-- Managing the team ----------------------------------------------------------
create function campaign_engine.team_workspace() returns uuid
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$ declare ws uuid; begin
  select workspace_id into ws from public.campaign_members where user_id=auth.uid() and role in ('owner','admin');
  if ws is null then raise exception 'Only the account owner or a Full member can change the team.' using errcode='42501'; end if;
  return ws;
end $$;

create function public.campaign_team_list() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=team_workspace(); begin
  return coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'linkedin_url',linkedin_url,'email',email,
    'role',role,'token',case when user_id is null then token end,'joined_at',joined_at,'joined_as',joined_as,
    'me',user_id is not distinct from auth.uid()) order by invited_at) from public.campaign_team where workspace_id=ws),'[]'::jsonb);
end $$;

create function public.campaign_team_invite(p_name text,p_linkedin text,p_email text,p_role text) returns uuid
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=team_workspace(); slug text; mail text:=nullif(lower(btrim(coalesce(p_email,''))),''); new_id uuid; begin
  slug:=(regexp_match(btrim(coalesce(p_linkedin,'')),'^(?:https?://)?(?:[a-z]{2,3}\.)?linkedin\.com/in/([^/?#\s]+)/?(?:[?#].*)?$','i'))[1];
  if btrim(coalesce(p_name,''))='' then raise exception 'Enter their name.'; end if;
  if slug is null then raise exception 'Enter their LinkedIn profile link (linkedin.com/in/...).'; end if;
  if mail is not null and mail !~ '^[^\s@,;"''<>]+@[^\s@,;"''<>]+\.[a-z]{2,}$' then
    raise exception 'This email does not look right. You can leave it empty.'; end if;
  if p_role is null or p_role not in ('full','followup') then raise exception 'Pick an access level.'; end if;
  perform 1 from public.campaign_workspaces where id=ws for update;
  if (select count(*) from public.campaign_team where workspace_id=ws)>=10 then raise exception 'Limit reached (10 people).'; end if;
  insert into public.campaign_team(workspace_id,name,linkedin_url,email,role,invited_by)
    values(ws,left(btrim(p_name),120),'https://www.linkedin.com/in/'||lower(slug),mail,p_role,auth.uid())
    on conflict (workspace_id,linkedin_url) do nothing returning id into new_id;
  if new_id is null then raise exception 'This LinkedIn profile already has access.'; end if;
  insert into public.campaign_audit(workspace_id,actor_id,event) values(ws,auth.uid(),'team invite '||new_id||' '||p_role);
  return new_id;
end $$;

create function public.campaign_team_role(p_id uuid,p_role text) returns void
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=team_workspace(); t public.campaign_team; begin
  if p_role is null or p_role not in ('full','followup') then raise exception 'Pick an access level.'; end if;
  select * into t from public.campaign_team where id=p_id and workspace_id=ws for update;
  if t.id is null then raise exception 'This person is no longer in the team.'; end if;
  if t.user_id=auth.uid() then raise exception 'You cannot change your own access.'; end if;
  update public.campaign_team set role=p_role where id=t.id;
  if t.user_id is not null then
    if p_role='full' then
      insert into public.campaign_members(user_id,workspace_id,role) values(t.user_id,ws,'admin') on conflict (user_id) do nothing;
    else delete from public.campaign_members where user_id=t.user_id and workspace_id=ws and role<>'owner'; end if;
  end if;
  insert into public.campaign_audit(workspace_id,actor_id,event) values(ws,auth.uid(),'team access '||t.id||' '||p_role);
end $$;

create function public.campaign_team_remove(p_id uuid) returns void
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=team_workspace(); t public.campaign_team; begin
  select * into t from public.campaign_team where id=p_id and workspace_id=ws for update;
  if t.id is null then return; end if;
  if t.user_id=auth.uid() then raise exception 'You cannot remove your own access.'; end if;
  delete from public.campaign_members where user_id=t.user_id and workspace_id=ws and role<>'owner';
  delete from public.campaign_team where id=t.id;
  insert into public.campaign_audit(workspace_id,actor_id,event) values(ws,auth.uid(),'team remove '||t.id);
end $$;

-- Joining: the personal link, or the LinkedIn email the owner typed. The link works
-- once, for one LinkedIn sign-in. Someone who already has access uses up nothing.
create function public.campaign_team_join(p_token text default null) returns boolean
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare me uuid:=auth.uid(); mail text; who text; t public.campaign_team; begin
  if me is null then raise exception 'Sign in first.' using errcode='42501'; end if;
  if exists(select 1 from public.campaign_members where user_id=me)
    or exists(select 1 from public.campaign_team where user_id=me) then return true; end if;
  select case when i.identity_data->>'email_verified'='true' then lower(i.identity_data->>'email') end,
    left(concat_ws(', ',nullif(i.identity_data->>'name',''),i.identity_data->>'email'),300) into mail,who
    from auth.identities i where i.user_id=me and i.provider='linkedin_oidc' limit 1;
  if not found then return false; end if;
  select * into t from public.campaign_team x where x.user_id is null and (x.token=p_token or x.email=mail)
    order by (x.token=p_token) desc nulls last,x.invited_at limit 1 for update;
  if t.id is null then return false; end if;
  update public.campaign_team set user_id=me,joined_as=who,joined_at=now() where id=t.id;
  if t.role='full' then
    insert into public.campaign_members(user_id,workspace_id,role) values(me,t.workspace_id,'admin');
  end if;
  insert into public.campaign_audit(workspace_id,actor_id,event) values(t.workspace_id,me,'team joined '||t.id);
  return true;
end $$;

-- Reading one conversation ---------------------------------------------------
-- Tells the server function where the conversation of a person who replied is.
-- Only people on the follow-up list: nothing else in the LinkedIn inbox can be asked for.
-- The words are read from LinkedIn at that moment and stored nowhere.
alter table campaign_engine.history_replies add column chat_id text;
create function public.campaign_conversation_target(p_user uuid,p_source text,p_id text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=followup_workspace(p_user); r jsonb; begin
  if p_source='campaign' then
    select jsonb_build_object('workspace',ws,'account',s.unipile_account_id,'chat',ct.chat_id,'slug',ct.linkedin_public_id) into r
      from campaign_contacts ct join campaigns c on c.id=ct.campaign_id join sender_accounts s on s.id=c.sender_account_id
      where ct.workspace_id=ws and ct.id::text=p_id and s.execution_mode='live'
        and exists(select 1 from inbox_messages m where m.contact_id=ct.id and m.direction='in');
  elsif p_source='botdog' then
    select jsonb_build_object('workspace',ws,'account',s.unipile_account_id,'chat',h.chat_id,'slug',h.linkedin_public_id) into r
      from history_replies h join sender_accounts s on s.workspace_id=ws and s.execution_mode='live'
      where h.workspace_id=ws and h.id=p_id limit 1;
  end if;
  return r;
end $$;
create function public.campaign_conversation_found(p_workspace uuid,p_id text,p_chat text) returns void
language sql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
  update history_replies set chat_id=p_chat where workspace_id=p_workspace and id=p_id;
$$;

revoke all on all functions in schema campaign_engine from public,anon,authenticated;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
    and p.proname in ('campaign_conversation_target','campaign_conversation_found') loop
    execute format('revoke all on function %s from public,anon,authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
    and p.proname in ('campaign_team_list','campaign_team_invite','campaign_team_role','campaign_team_remove','campaign_team_join') loop
    execute format('revoke all on function %s from public,anon',f);
    execute format('grant execute on function %s to authenticated,service_role',f);
  end loop;
end $$;
