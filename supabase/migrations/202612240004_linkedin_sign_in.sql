-- Sign in with LinkedIn. The LinkedIn email is often not the email a person was
-- given access with, so an administrator lists the LinkedIn email once and the
-- first LinkedIn sign-in opens that workspace. Additive: no existing row changes.
create table public.campaign_login_access (
  linkedin_email text primary key check (linkedin_email=lower(btrim(linkedin_email)) and linkedin_email like '%_@_%'),
  workspace_id uuid not null references public.campaign_workspaces(id) on delete cascade,
  role text not null check (role in ('owner','admin','viewer')),
  radar_owner text,
  claimed_by uuid references auth.users(id) on delete set null,
  claimed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.campaign_login_access enable row level security;
revoke all on public.campaign_login_access from public,anon,authenticated;
grant all on public.campaign_login_access to service_role;

-- Called by the app right after sign-in. Only an email LinkedIn itself reports as
-- verified counts, each entry opens one login, and existing members are untouched.
create function public.campaign_claim_access() returns boolean
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare me uuid:=auth.uid(); a public.campaign_login_access; begin
  if me is null then raise exception 'Sign in first.' using errcode='42501'; end if;
  if exists(select 1 from public.campaign_members where user_id=me) then return true; end if;
  select x.* into a from public.campaign_login_access x join auth.identities i
    on lower(i.identity_data->>'email')=x.linkedin_email
    where i.user_id=me and i.provider='linkedin_oidc' and i.identity_data->>'email_verified'='true'
      and x.claimed_at is null limit 1 for update of x;
  if a.linkedin_email is null then return false; end if;
  insert into public.campaign_members(user_id,workspace_id,role,radar_owner)
    values(me,a.workspace_id,a.role,a.radar_owner) on conflict (user_id) do nothing;
  update public.campaign_login_access set claimed_by=me,claimed_at=now() where linkedin_email=a.linkedin_email;
  insert into public.campaign_audit(workspace_id,actor_id,event) values(a.workspace_id,me,'LinkedIn sign-in linked');
  return true;
end $$;
revoke all on function public.campaign_claim_access() from public,anon;
grant execute on function public.campaign_claim_access() to authenticated,service_role;
