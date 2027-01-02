-- Radar campaigns on the engine: invitation-only sequences, profile lookups paced
-- by daily limits, no messages to people who were already connected, and new Radar
-- prospects joining a running campaign. Additive: no existing row is rewritten.

alter table campaign_engine.campaign_contacts add column priority smallint not null default 3;

-- One lookup is one profile request on the member's own LinkedIn account. A large
-- list must not be looked up at once: keep a small stock ready to invite, and
-- never exceed the account's own daily invitation + message limits. A campaign
-- scheduled for a later date does not use up the stock before it starts.
create function campaign_engine.lookup_room(p_sender uuid,p_now timestamptz) returns boolean
language sql stable set search_path=pg_catalog,campaign_engine,pg_temp as $$
  select s.execution_mode<>'live' or (
    (select count(*) from campaign_actions a where a.sender_account_id=s.id and a.type='lookup'
      and a.created_at>=(date_trunc('day',p_now at time zone s.timezone) at time zone s.timezone))
      < s.daily_invite_limit+s.daily_message_limit
    and (select count(*) from campaign_actions a join campaigns c on c.id=a.campaign_id
      where a.sender_account_id=s.id and a.type='lookup' and a.status in ('pending','claimed') and c.status='running'
      and c.started_at<=p_now)
      +(select count(*) from campaign_contacts x join campaigns c on c.id=x.campaign_id
      where c.sender_account_id=s.id and c.status='running' and x.state='looked_up' and not x.paused
      and c.started_at<=p_now)
      < greatest(s.daily_invite_limit,5))
  from sender_accounts s where s.id=p_sender;
$$;

-- Small edits to installed functions; each must match exactly once.
do $$ declare f text; src text; e text[]; edits text[][]; begin
  foreach f in array array['campaign_engine.start_m2(uuid,timestamptz)','campaign_engine.plan_m2(timestamptz,int)'] loop
    src:=pg_get_functiondef(f::regprocedure);
    edits:=case when f like '%start_m2%' then array[
    -- A sequence needs an invitation or a message.
    array['where campaign_id=c.id and type=''message'') or',
      'where campaign_id=c.id and type in (''message'',''invite'')) or']] else array[
    -- Paced lookups, best grade first and after due messages; no message to people
    -- connected before the campaign; a campaign fed by Radar stays open.
    array['order by x.next_action_at,x.id limit',
      'and (x.state<>''queued'' or pc.sender_account_id=any(array(select sa.id from sender_accounts sa where lookup_room(sa.id,p_now))))
    order by (x.state=''queued''),case when x.state=''queued'' then x.priority end,x.next_action_at,x.id limit'],
    array['if ct.state=''queued'' then kind:=''lookup'';',
      'if ct.state=''queued'' then
      if not lookup_room(c.sender_account_id,p_now) then continue; end if;
      kind:=''lookup'';'],
    array['if st.type=''message'' and ct.state not in (''connected'',''messaging'') then',
      'if st.type=''message'' and ct.state=''connected'' and ct.invite_sent_at is null and c.settings->>''only_new_connections''=''true'' then
        update campaign_contacts set state=''finished'',last_error=''Already connected before this campaign'',updated_at=p_now where id=ct.id;
        continue;
      end if;
      if st.type=''message'' and ct.state not in (''connected'',''messaging'') then'],
    array['set status=''completed'' where pc.status=''running'' and',
      'set status=''completed'' where pc.status=''running'' and not pc.settings ? ''radar_source'' and']] end;
    foreach e slice 1 in array edits loop
      if length(src)-length(replace(src,e[1],''))<>length(e[1]) then
        raise exception 'Engine function changed; review this migration: %',left(e[1],60);
      end if;
      src:=replace(src,e[1],e[2]);
    end loop;
    execute src;
  end loop;
end $$;

create function campaign_engine.grade_priority(p_grade text) returns smallint language sql immutable
set search_path=pg_catalog,pg_temp as $$
  select (case upper(coalesce(p_grade,'')) when 'A' then 1 when 'B' then 2 when 'C' then 4 when 'D' then 5 else 3 end)::smallint;
$$;

-- linkedin.com/in/jos%C3%A9 -> josé; the engine encodes it again when it calls LinkedIn.
create function campaign_engine.profile_slug(p_url text) returns text language plpgsql immutable
set search_path=pg_catalog,pg_temp as $$ begin
  return (select lower(convert_from(string_agg(case when m[1] ~ '^%[0-9A-Fa-f]{2}$' then decode(substr(m[1],2),'hex')
      else convert_to(m[1],'UTF8') end,''::bytea order by o),'UTF8'))
    from regexp_matches(substring(p_url from 'linkedin\.com/in/([^/?#[:space:]]+)'),'(%[0-9A-Fa-f]{2}|.)','g') with ordinality x(m,o));
exception when others then return null; end $$;

-- New Radar prospects join the running campaign that names them as its source:
-- settings {"radar_source":"targets"|"bridges","radar_owner":"<key>"}. Best grade
-- first. People already sent to Botdog, or already connected, are left out.
create function public.campaign_engine_radar_feed(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare c campaigns; mode text; n int; total int:=0; begin
  for c in select * from campaigns where status='running' and settings ? 'radar_source' for update skip locked loop
    select execution_mode into mode from sender_accounts where id=c.sender_account_id;
    if c.settings->>'radar_source'='targets' then
      update campaign_contacts x set priority=grade_priority(t.grade) from public.targets t
        where x.campaign_id=c.id and x.state='queued' and t.owner_key=c.settings->>'radar_owner'
        and t.lead_id=x.radar_prospect_id and x.priority<>grade_priority(t.grade);
    end if;
    insert into campaign_contacts(workspace_id,campaign_id,radar_prospect_id,linkedin_public_id,first_name,last_name,company,title,priority,next_action_at)
      select distinct on (r.slug) c.workspace_id,c.id,r.ref,r.slug,r.first_name,r.last_name,r.company,r.title,r.priority,p_now
      from (
        select t.lead_id ref,profile_slug(t.linkedin_url) slug,coalesce(t.first_name,'') first_name,
          coalesce(t.last_name,'') last_name,coalesce(t.company,'') company,coalesce(t.title,'') title,grade_priority(t.grade) priority
          from public.targets t where c.settings->>'radar_source'='targets' and t.owner_key=c.settings->>'radar_owner'
          and t.botdog_pushed is null and coalesce(t.connection,'') not in ('1','1st')
        union all
        select b.urn,profile_slug(b.linkedin_url),split_part(btrim(coalesce(b.name,'')),' ',1),
          btrim(substr(btrim(coalesce(b.name,'')),length(split_part(btrim(coalesce(b.name,'')),' ',1))+1)),coalesce(b.source,''),coalesce(b.title,''),1::smallint
          from public.bridges b where c.settings->>'radar_source'='bridges' and b.owner_key=c.settings->>'radar_owner'
          and b.active and b.botdog_pushed is null and coalesce(b.connection,'') not in ('1','1st')
      ) r
      where r.slug is not null and r.slug !~ '[/%[:space:]]' and not exists(select 1 from campaign_contacts x join campaigns xc on xc.id=x.campaign_id
        join sender_accounts xs on xs.id=xc.sender_account_id where x.workspace_id=c.workspace_id
        and lower(x.linkedin_public_id)=r.slug and (x.campaign_id=c.id or (x.state<>'removed' and xs.execution_mode=mode)))
      order by r.slug,r.priority limit 500;
    get diagnostics n=row_count; total:=total+n;
  end loop;
  return total;
end $$;

revoke all on all functions in schema campaign_engine from public,anon,authenticated;
revoke all on function public.campaign_engine_radar_feed(timestamptz) from public,anon,authenticated;
grant execute on function public.campaign_engine_radar_feed(timestamptz) to service_role;

do $$ begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('campaign-radar-feed','*/10 * * * *','select public.campaign_engine_radar_feed();');
  end if;
end $$;
