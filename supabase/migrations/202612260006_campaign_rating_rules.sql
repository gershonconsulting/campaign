-- Olivier, 2026-12-25: "Interest is based on the response we get from the prospect."
-- "Fit is based on the match between the ICP and the profile."
-- So a refusal no longer lowers Fit. Until a campaign has a target of its own, the only
-- ICP on file is Radar's: it rates earlier campaigns and those fed by Radar; other
-- campaigns (such as introductions to investors) have no Fit. fit_from says which.
-- Small edits to the installed function; each must match exactly once.
do $$ declare src text; edited text; e text[]; begin
  src:=pg_get_functiondef('public.campaign_followups()'::regprocedure);
  foreach e slice 1 in array array[
    ['null::text botdog','null::text botdog,c.settings ? ''radar_source'' radar'],
    [',r.botdog_chat',',r.botdog_chat,true'],
    ['coalesce(r.manual_fit,g.fit,title_fit(owner,p.title),
        -- Pulse: a refusal is a Low fit when nothing else is known.
        case when r.reason in (''declined'',''later'',''selling'') then ''Low'' end) fit',
     'coalesce(r.manual_fit,case when p.radar then coalesce(g.fit,title_fit(owner,p.title)) end) fit,
      case when p.radar then case when g.fit is not null then ''radar'' when title_fit(owner,p.title) is not null then ''title'' end
        else ''no_target'' end fit_from']
  ] loop
    edited:=replace(src,e[1],e[2]);
    if length(edited)-length(src)<>length(e[2])-length(e[1]) then
      raise exception 'campaign_followups changed; review this migration'; end if;
    src:=edited;
  end loop;
  execute src;
end $$;

-- Someone who could not be read now goes behind everyone never tried, so one refusal
-- does not hold up the list.
create or replace function public.campaign_rating_release(p_workspace uuid,p_source text,p_id text) returns void
language sql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
  update reply_ratings set checked_at=now()-interval '1 day' where workspace_id=p_workspace and source=p_source and reply_id=p_id;
$$;

-- Once rated, a person is read again only for a newer answer.
do $$ declare src text; edited text; begin
  src:=pg_get_functiondef('public.campaign_rating_next(timestamptz)'::regprocedure);
  edited:=replace(src,'and coalesce(p.done_at<p.at,true))','and coalesce(p.done_at<p.at,true) and (r.interest is null or r.rated_at<p.at))');
  if edited=src then raise exception 'campaign_rating_next changed; review this migration'; end if;
  execute edited;
end $$;
