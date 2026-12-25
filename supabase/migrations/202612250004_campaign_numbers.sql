-- Every campaign name starts with its number (Olivier, 2026-12-25). The app numbers
-- its own drafts; this covers campaigns created directly on the engine. The next
-- number follows the highest one used by the workspace, Botdog's included.
create function campaign_engine.number_campaign() returns trigger language plpgsql
security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare n int; begin
  if new.name ~ '^\s*\d{1,4}\s*-\s+' then return new; end if;
  perform pg_advisory_xact_lock(hashtext('campaign-number'),hashtext(new.workspace_id::text));
  select coalesce(max((substring(x.name from '^\s*(\d{1,4})\s*-\s'))::int),0)+1 into n from (
    select name from campaigns where workspace_id=new.workspace_id
    union all select name from history_campaigns where workspace_id=new.workspace_id
    union all select c->>'name' from public.campaign_workspaces w,
      jsonb_array_elements(case when jsonb_typeof(w.data->'campaigns')='array' then w.data->'campaigns' else '[]' end) c
      where w.id=new.workspace_id) x;
  new.name:=n||' - '||btrim(new.name);
  return new;
end $$;
revoke all on function campaign_engine.number_campaign() from public,anon,authenticated;
create trigger number_campaign before insert on campaign_engine.campaigns
  for each row execute function campaign_engine.number_campaign();
