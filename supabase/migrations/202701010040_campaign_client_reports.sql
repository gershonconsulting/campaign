-- Each account's own daily report, to the addresses its user gave (Olivier, 2027-01-01: "ask emails
-- for reports"). Until now there was one report with every account in it, for Gershon only.
-- Only adds: campaign_engine_report(), the report of all accounts, is not touched (his choice,
-- 2027-01-02).
-- 1. campaign_account_report() is the same report for one account. It is made from the installed
--    campaign_engine_report(), and every table it reads is narrowed first, so no line can mix two
--    accounts. Without an account it is empty. A later change to one must be made to both.
do $$ declare src text; edited text; begin
  src:=pg_get_functiondef('public.campaign_engine_report(date)'::regprocedure);
  edited:=replace(src,'CREATE OR REPLACE FUNCTION public.campaign_engine_report(p_day date DEFAULT NULL::date)',
    'CREATE FUNCTION public.campaign_account_report(p_day date, p_workspace uuid)');
  if edited=src then raise exception 'campaign_engine_report changed; review this migration'; end if;
  src:=edited;
  edited:=replace(src,'with w as (',
    'with campaigns as not materialized (select * from campaign_engine.campaigns where workspace_id=p_workspace'
    ||'), campaign_contacts as not materialized (select * from campaign_engine.campaign_contacts where workspace_id=p_workspace'
    ||'), campaign_actions as not materialized (select * from campaign_engine.campaign_actions x where exists(select 1 from campaign_engine.campaigns c where c.id=x.campaign_id and c.workspace_id=p_workspace)'
    ||'), sender_accounts as not materialized (select * from campaign_engine.sender_accounts where workspace_id=p_workspace'
    ||'), w as (');
  if edited=src then raise exception 'campaign_engine_report changed; review this migration'; end if;
  execute edited;
end $$;
revoke all on function public.campaign_account_report(date,uuid) from public,anon,authenticated;
grant execute on function public.campaign_account_report(date,uuid) to service_role;

-- 2. Who gets which report today. A null workspace is the report of all accounts: only for the
--    platform administrator, when their own account wants reports. An account gets its own report
--    once it is switched on, has addresses and has a campaign on the sending engine.
create function public.campaign_report_targets() returns jsonb
language sql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
  with wanted as (select id,name,data->'settings' s from public.campaign_workspaces
    where data->'settings'->>'digest'='true'),
  mine as (select id,name,(select jsonb_agg(distinct lower(btrim(e))) from (
      select e from jsonb_array_elements_text(case when jsonb_typeof(s->'reportEmails')='array'
        then s->'reportEmails' else '[]'::jsonb end) with ordinality x(e,n) order by n limit 5) x
      where length(e)<=200 and lower(btrim(e)) ~ '^[^\s@,;"''<>]+@[^\s@,;"''<>]+\.[a-z]{2,}$') emails
    from wanted where exists(select 1 from campaigns c where c.workspace_id=wanted.id and c.status<>'archived'))
  select coalesce(jsonb_agg(t),'[]'::jsonb) from (
    select jsonb_build_object('workspace',null,'name','','emails','[]'::jsonb) t
      where exists(select 1 from wanted w join public.campaign_members m on m.workspace_id=w.id
        join platform_admins a on a.user_id=m.user_id)
    union all
    select jsonb_build_object('workspace',id,'name',name,'emails',emails) from mine where emails is not null) x;
$$;
revoke all on function public.campaign_report_targets() from public,anon,authenticated;
grant execute on function public.campaign_report_targets() to service_role;
