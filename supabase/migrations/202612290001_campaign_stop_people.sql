-- Stopping a person really stops them, and replies to an invitation are seen.
-- 1. campaign_engine_stop_people: used by "Blacklist & stop" and "Stop sequences".
-- 2. The Radar feed leaves out blacklisted and unticked people, and holds queued people who get unticked.
-- 3. campaign_engine_watch also returns people who connected but were never messaged
--    (invitation-only campaigns), so an answer to the invitation reaches Follow-ups.

-- p_app_campaign null = every campaign of the workspace. Returns how many people were stopped.
-- An invitation already sent stays on LinkedIn; nothing after it goes out.
create function public.campaign_engine_stop_people(p_workspace uuid,p_app_campaign text,p_slugs text[],
  p_now timestamptz default now()) returns int
language plpgsql security definer set search_path=pg_catalog,campaign_engine,public,pg_temp as $$
declare i uuid; n int:=0; begin
  for i in select ct.id from campaign_contacts ct join campaigns c on c.id=ct.campaign_id
    where ct.workspace_id=p_workspace and (p_app_campaign is null or c.app_campaign_id=p_app_campaign)
    and ct.state not in ('replied','finished','failed','removed','invite_expired')
    and lower(ct.linkedin_public_id)=any(select lower(s) from unnest(p_slugs) s) order by ct.id loop
    perform public.campaign_engine_contact_control(i,'remove',p_now);
    n:=n+1;
  end loop;
  return n;
end $$;
revoke all on function public.campaign_engine_stop_people(uuid,text,text[],timestamptz) from public,anon,authenticated;
grant execute on function public.campaign_engine_stop_people(uuid,text,text[],timestamptz) to service_role;

-- Same rules as blacklisted() in src/engine.ts. An empty value never matches.
create function campaign_engine.is_blacklisted(p_workspace uuid,p_slug text,p_company text,p_title text) returns boolean
language sql stable set search_path=pg_catalog,campaign_engine,pg_temp as $$
  select exists(select 1 from public.campaign_workspaces w,
    jsonb_array_elements(case when jsonb_typeof(w.data->'blacklist')='array' then w.data->'blacklist' else '[]'::jsonb end) b
    where w.id=p_workspace and btrim(coalesce(b->>'value',''))<>'' and case b->>'kind'
      when 'profile' then profile_slug(b->>'value')=lower(p_slug)
      when 'company' then position(lower(b->>'value') in lower(coalesce(p_company,'')))>0
      else position(lower(b->>'value') in lower(coalesce(p_title,'')))>0 end);
$$;
revoke all on function campaign_engine.is_blacklisted(uuid,text,text,text) from public,anon,authenticated;

-- Small edits to the installed functions; each must match exactly once.
do $$ declare f text; src text; e text[]; i int; begin
  foreach f in array array['public.campaign_engine_radar_feed(timestamptz)','public.campaign_engine_watch(timestamptz)'] loop
    src:=pg_get_functiondef(f::regprocedure);
    e:=case when f like '%feed%' then array[
      'and t.lead_id=x.radar_prospect_id and x.priority<>grade_priority(t.grade);',
      'and t.lead_id=x.radar_prospect_id and x.priority<>grade_priority(t.grade);
      -- Unticked in Radar: held. Ticked again: released. Only our own holds are ever released.
      update campaign_contacts x set paused=not coalesce(t.selected,false),updated_at=p_now,
          last_error=case when coalesce(t.selected,false) then null else ''Not ticked in Radar'' end from public.targets t
        where x.campaign_id=c.id and x.state=''queued'' and t.owner_key=c.settings->>''radar_owner'' and t.lead_id=x.radar_prospect_id
        and case when coalesce(t.selected,false) then x.paused and x.last_error=''Not ticked in Radar'' else not x.paused end;',
      'and t.botdog_pushed is null and coalesce(t.connection',
      'and t.selected and t.botdog_pushed is null and coalesce(t.connection',
      'where r.slug is not null',
      'where not is_blacklisted(c.workspace_id,r.slug,r.company,r.title) and r.slug is not null']
      else array['order by ct.replies_checked_at nulls first,ct.last_message_at limit 500) q),''[]''::jsonb));',
      'order by ct.replies_checked_at nulls first,ct.last_message_at limit 500) q),''[]''::jsonb),
    -- Connected through an invitation, no message from us yet: an answer here was never looked for.
    ''connected'',coalesce((select jsonb_agg(m) from (select jsonb_build_object(''id'',ct.id,''provider_id'',ct.provider_id,
        ''since'',coalesce(ct.invite_sent_at,ct.connected_at),''checked'',ct.replies_checked_at) m
      from campaign_contacts ct join campaigns c on c.id=ct.campaign_id
      where c.sender_account_id=s.id and ct.chat_id is null and coalesce(ct.provider_id,'''')<>'''' and ct.state in (''connected'',''finished'')
        and ct.connected_at>p_now-interval ''45 days''
      order by ct.replies_checked_at nulls first,ct.connected_at limit 500) q),''[]''::jsonb));'] end;
    for i in 1..array_length(e,1)/2 loop
      if length(src)-length(replace(src,e[2*i-1],''))<>length(e[2*i-1]) then
        raise exception '% changed (edit %); review this migration',f,i;
      end if;
      src:=replace(src,e[2*i-1],e[2*i]);
    end loop;
    execute src;
  end loop;
end $$;
