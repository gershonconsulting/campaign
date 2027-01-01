-- Admin page (Olivier, 2027-01-01: "an Admin section where I can see our current users", "With the
-- number of campaigns in place, running and some stats"). It crosses client accounts, so a role
-- inside a workspace never opens it: only the logins listed in platform_admins do. Read only.
create table campaign_engine.platform_admins(
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table campaign_engine.platform_admins enable row level security;
revoke all on campaign_engine.platform_admins from public,anon,authenticated;

-- Tells the menu whether to show Admin. The list below checks again by itself.
create function public.campaign_is_admin() returns boolean language sql stable security definer
set search_path=pg_catalog,pg_temp as $$
  select exists(select 1 from campaign_engine.platform_admins where user_id=auth.uid());
$$;

-- Every account with its people, LinkedIn accounts and results. Invitation links are never returned.
-- Only what Campaign sent itself: no earlier campaigns, no hidden ones, like the Dashboard.
create function public.campaign_admin_accounts() returns jsonb language plpgsql stable security definer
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
      coalesce(u.email,t.email) email,t.linkedin_url,l.role,t.invited_at,t.joined_at,u.last_sign_in_at,
      greatest(u.last_sign_in_at,(select max(s.refreshed_at) at time zone 'UTC' from auth.sessions s where s.user_id=u.id)) last_seen_at,
      true signed_in
      from logins l left join auth.users u on u.id=l.user_id
      left join public.campaign_team t on t.user_id=l.user_id and t.workspace_id=l.workspace_id
    union all
    select workspace_id,name,email,linkedin_url,case role when 'full' then 'admin' else role end,
      invited_at,null,null,null,false from public.campaign_team where user_id is null
    union all
    -- Access given by LinkedIn email, not used yet. Only the email is known.
    select l.workspace_id,null,l.linkedin_email,null,l.role,l.created_at,null,null,null,false
      from public.campaign_login_access l where l.claimed_at is null and not exists(select 1 from public.campaign_team t
        where t.workspace_id=l.workspace_id and lower(t.email)=lower(l.linkedin_email))
  )
  select jsonb_build_object('generated_at',now(),'accounts',coalesce(jsonb_agg(jsonb_build_object(
    'id',w.id,'name',w.name,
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
revoke all on function public.campaign_is_admin(),public.campaign_admin_accounts() from public,anon,authenticated;
grant execute on function public.campaign_is_admin(),public.campaign_admin_accounts() to authenticated;
