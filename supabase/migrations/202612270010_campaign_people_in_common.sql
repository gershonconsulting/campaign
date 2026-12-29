-- People in common (Olivier, 2026-12-27: "When we send an invitation for new connection we need to
-- know how many people they have in common"). The number comes with the profile that is already read
-- before every invitation: no extra LinkedIn request. NULL = LinkedIn did not give it, never 0.
alter table campaign_engine.campaign_contacts add column shared_connections int check (shared_connections>=0);

-- Patched in place: the rest of each function stays as installed.
do $$
declare d text; p text[]; begin
  foreach p slice 1 in array array[
    ['public.campaign_engine_complete(uuid,uuid,timestamptz,jsonb)',
     'update campaign_contacts set provider_id=ct.provider_id,',
     'update campaign_contacts set provider_id=ct.provider_id,
      shared_connections=case when live and jsonb_typeof(p_result->''shared_connections'')=''number''
        then (p_result->>''shared_connections'')::int else shared_connections end,'],
    ['public.campaign_people(uuid,text,text,int)',
     'invite_sent_at,connected_at,last_message_at,last_error from f',
     'invite_sent_at,connected_at,last_message_at,last_error,shared_connections from f'],
    -- Per campaign and day of the invitation: how many have a number (k), the sum (s), how many share at least one (w).
    ['public.campaign_results()',
     'jsonb_build_object(''generated_at'',now(),',
     'jsonb_build_object(''generated_at'',now(),
    ''shared'',coalesce((select jsonb_agg(to_jsonb(z) order by z.d) from (
      select ct.campaign_id c,(coalesce(i.resolved_at,i.created_at) at time zone ''America/New_York'')::date d,
        count(*)::int k,sum(ct.shared_connections)::int s,(count(*) filter (where ct.shared_connections>0))::int w
        from dispatch_intents i join campaign_contacts ct on ct.id=i.contact_id
        where ct.workspace_id=ws and i.status=''sent'' and i.type=''invite'' and ct.shared_connections is not null
        group by 1,2) z),''[]''::jsonb),']] loop
    d:=pg_get_functiondef(p[1]::regprocedure);
    if array_length(string_to_array(d,p[2]),1)<>2 then raise exception '% changed: %',p[1],p[2]; end if;
    execute replace(d,p[2],p[3]);
  end loop;
end $$;
