-- A person who opens a conversation is waiting for it. The background jobs (reply checks,
-- ratings) start every minute and used all 8 shared provider calls, so reading never got one.
-- They now stop at 5. Reading, and claiming a queued send, still use the full 8.
create or replace function public.campaign_engine_reserve_provider() returns integer
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare used timestamptz[]; n int; allowed timestamptz; at timestamptz; begin
  select requests into used from api_limiter where id='unipile-shared' for update;
  at:=clock_timestamp();
  select coalesce(array_agg(x order by x),'{}') into used from unnest(used) x where x>at-interval '60 seconds';
  n:=cardinality(used);
  allowed:=case when n>=5 then used[n-4]+interval '60 seconds' else take_token(at) end;
  return greatest(0,ceil(extract(epoch from allowed-at)))::int;
end $$;
create or replace function public.campaign_read_reserve_provider() returns integer
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare allowed timestamptz; at timestamptz:=clock_timestamp(); begin
  allowed:=take_token(at);
  return greatest(0,ceil(extract(epoch from allowed-at)))::int;
end $$;
revoke all on function public.campaign_engine_reserve_provider(),public.campaign_read_reserve_provider()
  from public,anon,authenticated;
grant execute on function public.campaign_engine_reserve_provider(),public.campaign_read_reserve_provider()
  to service_role;
