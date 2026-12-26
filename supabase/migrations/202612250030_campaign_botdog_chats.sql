-- Botdog knows, for each person who replied, the conversation and whose LinkedIn
-- account it is in. Both are collected ahead of time; what was written never is.
alter table campaign_engine.history_replies
  add column botdog_chat text,
  add column sender_id text,
  add column sender text,
  add column chat_read_at timestamptz;

-- Newest replies first; a person without a conversation is asked again once a day.
create function public.campaign_history_chats_due(p_workspace uuid,p_limit int default 100) returns text[]
language sql stable security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
  select coalesce(array_agg(id),'{}') from (select id from history_replies
    where workspace_id=p_workspace and (chat_read_at is null or botdog_chat is null and chat_read_at<now()-interval '1 day')
    order by chat_read_at nulls first,replied_at desc limit least(p_limit,200)) x;
$$;
create function public.campaign_history_chats_save(p_workspace uuid,p_chats jsonb) returns int
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$ declare n int; begin
  update history_replies r set botdog_chat=coalesce(nullif(x->>'chat',''),r.botdog_chat),sender_id=coalesce(x->>'sender_id',r.sender_id),
    sender=coalesce(x->>'sender',r.sender),chat_read_at=now()
    from jsonb_array_elements(p_chats) x where r.workspace_id=p_workspace and r.id=x->>'id';
  get diagnostics n=row_count; return n;
end $$;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
    and p.proname in ('campaign_history_chats_due','campaign_history_chats_save') loop
    execute format('revoke all on function %s from public,anon,authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
end $$;
