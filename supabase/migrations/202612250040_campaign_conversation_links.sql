-- "Open conversation" opens the exact conversation: LinkedIn's thread when it is known
-- (history_replies.chat_id was saved but never given to the screen), else Botdog's.
-- Small edits to the installed function; each must match exactly once.
do $$ declare src text; edited text; e text[]; begin
  src:=pg_get_functiondef('public.campaign_followups()'::regprocedure);
  foreach e slice 1 in array array[
    ['r.linkedin_public_id,null,h.id','r.linkedin_public_id,r.chat_id,h.id'],
    ['coalesce(ct.followup_done_at>=r.at,false) done','coalesce(ct.followup_done_at>=r.at,false) done,null::text botdog'],
    ['coalesce(r.followup_done_at>=r.replied_at,false)','coalesce(r.followup_done_at>=r.replied_at,false),r.botdog_chat']
  ] loop
    edited:=replace(src,e[1],e[2]);
    if length(edited)-length(src)<>length(e[2])-length(e[1]) then
      raise exception 'campaign_followups changed; review this migration'; end if;
    src:=edited;
  end loop;
  execute src;
end $$;
