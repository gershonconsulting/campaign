-- Invitations used against what the LinkedIn profile allows (Olivier, 2027-01-01: "show % of max
-- possibilities. How many invitations can we do per day per week per month based on the profile, and
-- how many we did for the period"). Read only: counts already kept by the sending engine, no LinkedIn
-- call. The maximums themselves are estimates and live in src/inviteUsage.ts.
create function campaign_engine.invite_usage(p_workspace uuid) returns jsonb language sql stable
set search_path=pg_catalog,campaign_engine,pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',s.id,'label',s.label,'account',w.name,'limit',s.daily_invite_limit,
    'working_days',cardinality(s.working_days),'timezone',s.timezone,
    'today',u.today,'week',u.week,'month',u.month,
    'hold_until',case when s.invites_hold_until>now() then s.invites_hold_until end,
    -- LinkedIn's own "limit reached" answer, not a refusal about one person.
    'refused_at',(select max(i.resolved_at) from dispatch_intents i where i.sender_account_id=s.id and i.type='invite'
      and i.status='not_sent' and i.refusal->>'code'='provider/usage_limit_reached' and i.resolved_at>now()-interval '30 days'),
    'plan',w.data->'settings'->'linkedinPlans'->>s.id::text,
    -- A Sales Navigator search that answered proves the subscription, when it can only be this account's.
    'sales_navigator',(select count(*) from sender_accounts o where o.workspace_id=s.workspace_id)=1
      and exists(select 1 from signal_checks k where k.workspace_id=s.workspace_id and k.finished_at is not null and k.error is null)
    ) order by w.name,s.label),'[]'::jsonb)
  from sender_accounts s join public.campaign_workspaces w on w.id=s.workspace_id
  cross join lateral (select (now() at time zone s.timezone)::date today) d
  -- Rolling periods, like LinkedIn's: today included.
  cross join lateral (select coalesce(sum(k.invites_sent) filter (where k.date=d.today),0) as today,
      coalesce(sum(k.invites_sent) filter (where k.date>d.today-7),0) as week,coalesce(sum(k.invites_sent),0) as month
    from sender_daily_counters k where k.sender_account_id=s.id and k.execution_mode=s.execution_mode
      and k.date>d.today-30 and k.date<=d.today) u
  where p_workspace is null or s.workspace_id=p_workspace;
$$;
revoke all on function campaign_engine.invite_usage(uuid) from public,anon,authenticated;

create function public.campaign_invite_usage() returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,campaign_engine,pg_temp as $$
begin return invite_usage(my_workspace()); end $$;

create function public.campaign_admin_invite_usage() returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,campaign_engine,pg_temp as $$
begin
  if not public.campaign_is_admin() then
    raise exception 'This page is for the platform administrator only.' using errcode='42501';
  end if;
  return invite_usage(null);
end $$;
revoke all on function public.campaign_invite_usage(),public.campaign_admin_invite_usage() from public,anon,authenticated;
grant execute on function public.campaign_invite_usage(),public.campaign_admin_invite_usage() to authenticated;
