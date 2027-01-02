-- The Dashboard's moving graph (Olivier, 2027-01-01) needs the invitations of each of the last 30
-- days per LinkedIn account. Adds "days" to the answer; everything else stays the same. Read only.
do $$ declare src text:=pg_get_functiondef('campaign_engine.invite_usage(uuid)'::regprocedure);
  was text:='''today'',u.today,'; begin
  if length(src)-length(replace(src,was,''))<>length(was) then
    raise exception 'invite_usage changed; review this migration';
  end if;
  execute replace(src,was,'''days'',(select jsonb_agg(jsonb_build_object(''d'',g.day::date,''n'',coalesce(k.invites_sent,0)) order by g.day)
      from generate_series(d.today-29,d.today,interval ''1 day'') g(day) left join sender_daily_counters k
        on k.sender_account_id=s.id and k.execution_mode=s.execution_mode and k.date=g.day::date),
    '||was);
end $$;
