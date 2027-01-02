-- LinkedIn reads are limited by the provider to 100 a day per account for each kind of request.
-- Checking every 4 minutes asked for 360 and was refused most of the day. Every 30 minutes is 48.
do $$ declare f text:=pg_get_functiondef('public.campaign_engine_watch(timestamptz)'::regprocedure); begin
  if position('''4 minutes''' in f)=0 then raise exception 'campaign_engine_watch has changed'; end if;
  execute replace(f,'''4 minutes''','''30 minutes''');
end $$;
