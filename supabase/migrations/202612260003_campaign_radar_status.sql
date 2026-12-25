-- Onboarding: is the signed-in member's own Radar connected, and what is in it?
-- Same ownership rule as the import: the administrator's link, else the verified
-- sign-in email. Nothing can be claimed from the browser. Counts only, no people.
create function public.campaign_radar_status() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare owner text; mail text; owners text[]; r jsonb;
begin
  if not exists(select 1 from campaign_members where user_id=auth.uid()) then
    raise exception 'No Campaign workspace membership.' using errcode='42501'; end if;
  select radar_owner into owner from campaign_members where user_id=auth.uid();
  if owner is null then
    select lower(email) into mail from auth.users where id=auth.uid() and email_confirmed_at is not null;
    select array_agg(owner_key) into owners from users where email=mail and owner_key is not null;
    if array_length(owners,1)=1 then owner:=owners[1]; end if;
  end if;
  if owner is null then return jsonb_build_object('connected',false,'prospects',0,'top',0); end if;
  select jsonb_build_object('connected',true,'prospects',count(*),
    'top',count(*) filter(where grade in ('A+','A'))) into r
    from targets where owner_key=owner and (selected or selected is null);
  return r;
end $$;
revoke all on function public.campaign_radar_status() from public,anon;
grant execute on function public.campaign_radar_status() to authenticated;
