-- The kill switch and the scheduler secret move into the database, so turning
-- sending on or off needs no deployment setting. Default: sending is OFF.
alter table campaign_engine.engine_settings add column sending_enabled boolean not null default false;

-- Enforced in the database itself: live work is never claimed while the switch is off,
-- whatever the worker asks for.
alter function public.campaign_engine_claim(timestamptz,boolean) rename to claim_m3;
alter function public.claim_m3(timestamptz,boolean) set schema campaign_engine;
create function public.campaign_engine_claim(p_now timestamptz default now(),p_live boolean default false) returns jsonb
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$ begin
  return claim_m3(p_now,p_live and (select sending_enabled from engine_settings where id='global'));
end $$;

create function public.campaign_engine_config() returns jsonb
language sql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
  select jsonb_build_object('sending_enabled',sending_enabled,'pilot_mode',pilot_mode)
  from engine_settings where id='global';
$$;

-- Scheduler authentication against the Vault secret the cron jobs already use.
-- plpgsql so the Vault lookup is resolved at call time. Digest comparison only.
create function public.campaign_engine_cron_ok(p_secret text) returns boolean
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$ begin
  return exists(select 1 from vault.decrypted_secrets where name='campaign_engine_cron_secret'
    and length(decrypted_secret)>=32
    and sha256(convert_to(decrypted_secret,'UTF8'))=sha256(convert_to(coalesce(p_secret,''),'UTF8')));
end $$;

revoke all on all functions in schema campaign_engine from public,anon,authenticated;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname like 'campaign_engine_%' loop
    execute format('revoke all on function %s from public,anon,authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
end $$;
