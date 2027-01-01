-- The signed-in person's own plan, for Settings (2026-12-29, Olivier: "$200 per user per month on both platforms").
-- The plans, the payments and the admin page live with Radar, in the same database: table billing_users, migration
-- 202612290003_billing.sql of the radar repository, installed first. Everybody without a row there is free.
-- Read only. A payment that is only being asked for is not mentioned, and a Stripe test shows to administrators only.
create function public.campaign_my_plan() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare me uuid:=auth.uid(); ref text; adm boolean; b public.billing_users; begin
  if me is null then raise exception 'Sign in first.' using errcode='42501'; end if;
  ref:=coalesce((select 'team:'||id from public.campaign_team where user_id=me),
    (select 'member:'||user_id from public.campaign_members where user_id=me));
  if ref is null then raise exception 'No Campaign workspace membership.' using errcode='42501'; end if;
  adm:=exists(select 1 from public.campaign_members m join public.users u on u.owner_key=m.radar_owner
    where m.user_id=me and m.role='owner' and u.is_admin and u.status='active');
  select * into b from public.billing_users where product='campaign' and person_ref=ref
    and subscription_status in ('active','trialing','past_due','unpaid','incomplete','paused') and (livemode or adm);
  return jsonb_build_object('plan',case when b.product is null then 'free' else 'paid' end,
    'renews',case when b.ends_at is null then b.period_end end,'ends',b.ends_at,'admin',adm);
end $$;
revoke all on function public.campaign_my_plan() from public,anon;
grant execute on function public.campaign_my_plan() to authenticated,service_role;
