-- A refusal about one person ("This user has already handled a request from you in
-- the past 3 weeks") says nothing about the account, so it no longer counts towards
-- "two refusals in a row pause the sender". Everything else, including a refusal
-- with an unknown reason, still counts. Found 2026-12-25 on the first invitations.
create function campaign_engine.person_refusal(p_refusal jsonb) returns boolean language sql immutable
set search_path=pg_catalog,pg_temp as $$
  select coalesce(p_refusal->>'status'='422'
    and p_refusal->>'detail' ilike 'This user has already handled a request from you%',false);
$$;
revoke all on function campaign_engine.person_refusal(jsonb) from public,anon,authenticated;

-- Small edits to the installed function; each must match exactly once.
do $$ declare src text; e text[]; edits text[][]; begin
  src:=pg_get_functiondef('public.campaign_engine_dispatch_refused(uuid,int,text,text,timestamptz)'::regprocedure);
  edits:=array[
    array['and d.refusal is not null and','and d.refusal is not null and not person_refusal(d.refusal) and'],
    array['if streak>=2 then','if streak>=2 and not (select person_refusal(d.refusal) from dispatch_intents d where d.id=i.id) then']];
  foreach e slice 1 in array edits loop
    if length(src)-length(replace(src,e[1],''))<>length(e[1]) then
      raise exception 'dispatch_refused changed; review this migration: %',left(e[1],60);
    end if;
    src:=replace(src,e[1],e[2]);
  end loop;
  execute src;
end $$;
