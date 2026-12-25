-- "Open conversation" opens the exact LinkedIn thread for people who came from Botdog too.
-- history_replies.chat_id (202612250010) was saved but never given to the screen.
-- One small edit to the installed function, with or without the ratings (202612250020).
do $$ declare src text; edited text; begin
  src:=pg_get_functiondef('public.campaign_followups()'::regprocedure);
  edited:=replace(src,'r.linkedin_public_id,null,h.id','r.linkedin_public_id,r.chat_id,h.id');
  if length(edited)-length(src)<>length('r.chat_id')-length('null') then
    raise exception 'campaign_followups changed; review this migration'; end if;
  execute edited;
end $$;
