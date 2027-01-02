-- Someone may accept the invitation and write before message 1 goes out. The worker
-- now looks for that too, so it needs the time of the invitation; and a reply found
-- this way keeps its conversation, so Follow-ups opens it directly.
-- Small edits to the installed functions; each must match exactly once.
do $$ declare f text; src text; e text[]; begin
  foreach f in array array['public.campaign_engine_dispatch_begin(uuid,uuid,timestamptz)',
    'public.campaign_engine_reply(uuid,text,text,text,timestamptz)'] loop
    src:=pg_get_functiondef(f::regprocedure);
    e:=case when f like '%begin%' then array['''since'',ct.last_message_at)','''since'',ct.last_message_at,''invited'',ct.invite_sent_at)']
      else array['return public.campaign_engine_event(',
        'update campaign_contacts set chat_id=p_chat where id=ct.id and chat_id is null and p_chat<>'''';
  return public.campaign_engine_event('] end;
    if length(src)-length(replace(src,e[1],''))<>length(e[1]) then
      raise exception '% changed; review this migration',f;
    end if;
    execute replace(src,e[1],e[2]);
  end loop;
end $$;
