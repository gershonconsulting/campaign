-- Invitations sent by another tool stay open on LinkedIn longer than a campaign's own
-- "accept_timeout_days". A person taken over with such an invitation carries the date
-- until which an acceptance is still expected; everyone else keeps the campaign's rule.
alter table campaign_engine.campaign_contacts add column wait_until timestamptz;

-- Small edits to the installed planner; each must match exactly once.
do $$ declare src text; e text[]; edits text[][]; begin
  src:=pg_get_functiondef('campaign_engine.plan_m2(timestamptz,int)'::regprocedure);
  edits:=array[
    array['x.invite_sent_at+make_interval(days=>coalesce((pc.settings->>''accept_timeout_days'')::int,21))<=p_now',
      'coalesce(x.wait_until,x.invite_sent_at+make_interval(days=>coalesce((pc.settings->>''accept_timeout_days'')::int,21)))<=p_now'],
    array['if ct.invite_sent_at+make_interval(days=>coalesce((c.settings->>''accept_timeout_days'')::int,21))<=p_now then',
      'if coalesce(ct.wait_until,ct.invite_sent_at+make_interval(days=>coalesce((c.settings->>''accept_timeout_days'')::int,21)))<=p_now then']];
  foreach e slice 1 in array edits loop
    if length(src)-length(replace(src,e[1],''))<>length(e[1]) then
      raise exception 'plan_m2 changed; review this migration: %',left(e[1],60);
    end if;
    src:=replace(src,e[1],e[2]);
  end loop;
  execute src;
end $$;
