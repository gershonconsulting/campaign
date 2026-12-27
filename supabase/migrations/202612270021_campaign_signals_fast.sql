-- The first live page of 2026-12-27 ran into the 8-second limit: every person found was compared
-- with every contact of the workspace. The contacts are now read once. Same result.
create or replace function public.campaign_signal_found(p_token uuid,p_people text[],p_next int,p_more boolean) returns int
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare k signal_checks; n int; begin
  select * into k from signal_checks where token=p_token for update;
  if k.signal is null then return 0; end if;
  -- Only people already in a campaign of this workspace are kept.
  insert into lead_signals(workspace_id,person,signal,list) select k.workspace_id,p.person,k.signal,k.list from (
      select distinct person from campaign_contacts x cross join lateral unnest(person_keys(x)) person
        where x.workspace_id=k.workspace_id) p where p.person=any(p_people)
    on conflict (workspace_id,person,signal) do update set seen_at=now(),list=excluded.list;
  get diagnostics n=row_count;
  if not p_more then
    delete from lead_signals where workspace_id=k.workspace_id and signal=k.signal and list=k.list and not by_hand and seen_at<k.started_at;
  end if;
  update signal_checks set token=null,claimed_at=null,error=null,next_offset=case when p_more then p_next else 0 end,
    finished_at=case when p_more then finished_at else now() end,next_at=case when p_more then now() else now()+interval '7 days' end
    where token=p_token;
  perform refresh_signals(k.workspace_id);
  return n;
end $$;
