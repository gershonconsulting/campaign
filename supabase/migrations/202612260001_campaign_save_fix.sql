-- Saving from the app always failed: the last check named a row "old_c", which is
-- also a variable of the function, so PostgreSQL refused it as ambiguous. Same
-- check, different name. No table or row changes.
do $$ declare src text; edited text; a text; b text; begin
  a:='from jsonb_array_elements(w.data->''campaigns'') old_c where old_c->>''startedAt'' is not null and not exists(select 1 from jsonb_array_elements(p_data->''campaigns'') new_c where new_c->>''id''=old_c->>''id'')';
  b:='from jsonb_array_elements(w.data->''campaigns'') kept where kept->>''startedAt'' is not null and not exists(select 1 from jsonb_array_elements(p_data->''campaigns'') new_c where new_c->>''id''=kept->>''id'')';
  src:=pg_get_functiondef('public.campaign_save(jsonb,bigint)'::regprocedure);
  edited:=replace(src,a,b);
  if edited=src then raise exception 'campaign_save changed; review this migration'; end if;
  execute edited;
end $$;
