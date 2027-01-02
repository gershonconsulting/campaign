-- Campaigns that leave the screens without being deleted (Olivier, 2026-12-25: "let's build our
-- own campaigns"). Everything copied from Botdog is hidden, new copies included. Follow-ups, ratings
-- and numbering do not look at this. To show one again: update ... set hidden=false where id=...
alter table campaign_engine.campaigns add column hidden boolean not null default false;
alter table campaign_engine.history_campaigns add column hidden boolean not null default true;

-- campaign_results() reports the mark and the app filters on it, so a hidden campaign still opens
-- from Follow-ups. Patched in place: the rest of the function stays as installed.
do $$
declare d text:=pg_get_functiondef('public.campaign_results()'::regprocedure); p text[]; begin
  foreach p slice 1 in array array[
    ['select c.id,''campaign'' source,','select c.id,c.hidden,''campaign'' source,'],
    ['select h.id,''botdog'',','select h.id,h.hidden,''botdog'',']] loop
    if array_length(string_to_array(d,p[1]),1)<>2 then raise exception 'campaign_results() changed: %',p[1]; end if;
    d:=replace(d,p[1],p[2]);
  end loop;
  execute d;
end $$;
