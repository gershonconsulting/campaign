-- Message-only campaigns (people already connected) and invitation campaigns share
-- one LinkedIn account, and every new person costs one profile lookup a day's
-- allowance pays for. Until now a stock of people waiting for an invitation held
-- back every lookup, and a large message-only list could use up the lookups the
-- invitations need. Each kind now has its own share; the daily total is unchanged.
create function campaign_engine.lookup_lane(p_campaign uuid,p_now timestamptz) returns boolean
language sql stable set search_path=pg_catalog,campaign_engine,pg_temp as $$
  with c as (select x.id,x.sender_account_id,
      exists(select 1 from campaign_steps st where st.campaign_id=x.id and st.type='invite') invites
    from campaigns x where x.id=p_campaign),
  lanes as (select x.id,x.status,x.started_at,
      exists(select 1 from campaign_steps st where st.campaign_id=x.id and st.type='invite') invites
    from campaigns x join c on c.sender_account_id=x.sender_account_id),
  today as (select count(*) total,count(*) filter (where not l.invites) messages
    from campaign_actions a join c on c.sender_account_id=a.sender_account_id
    join lanes l on l.id=a.campaign_id join sender_accounts s on s.id=c.sender_account_id
    where a.type='lookup' and a.created_at>=(date_trunc('day',p_now at time zone s.timezone) at time zone s.timezone)),
  stock as (select
      (select count(*) from campaign_actions a join lanes l on l.id=a.campaign_id join c on c.invites=l.invites
        where a.type='lookup' and a.status in ('pending','claimed') and l.status='running' and l.started_at<=p_now)
      +(select count(*) from campaign_contacts x join lanes l on l.id=x.campaign_id join c on c.invites=l.invites
        where l.status='running' and l.started_at<=p_now and not x.paused
        and case when c.invites then x.state='looked_up' else x.state='connected' and x.last_message_at is null end) waiting),
  busy as (select exists(select 1 from campaign_contacts x join lanes l on l.id=x.campaign_id
      where not l.invites and l.status='running' and l.started_at<=p_now and x.state='queued' and not x.paused) messages)
  select s.execution_mode<>'live' or (
    today.total<s.daily_invite_limit+s.daily_message_limit
    and case when c.invites
      -- While message-only campaigns have people waiting, invitations keep their own
      -- number plus a few spare for people who turn out to be connected already.
      then stock.waiting<greatest(s.daily_invite_limit,5)
        and (not busy.messages or today.total-today.messages<s.daily_invite_limit+5)
      else stock.waiting<10 and today.messages<s.daily_message_limit end)
  from c join sender_accounts s on s.id=c.sender_account_id,today,stock,busy;
$$;
revoke all on function campaign_engine.lookup_lane(uuid,timestamptz) from public;

-- Small edits to the installed planner; each must match exactly once.
do $$ declare src text; e text[]; edits text[][]; begin
  src:=pg_get_functiondef('campaign_engine.plan_m2(timestamptz,int)'::regprocedure);
  edits:=array[
    array['pc.sender_account_id=any(array(select sa.id from sender_accounts sa where lookup_room(sa.id,p_now)))',
      'pc.id=any(array(select lc.id from campaigns lc where lc.status=''running'' and lookup_lane(lc.id,p_now)))'],
    array['if not lookup_room(c.sender_account_id,p_now) then continue; end if;',
      'if not lookup_lane(c.id,p_now) then continue; end if;']];
  foreach e slice 1 in array edits loop
    if length(src)-length(replace(src,e[1],''))<>length(e[1]) then
      raise exception 'plan_m2 changed; review this migration: %',left(e[1],60);
    end if;
    src:=replace(src,e[1],e[2]);
  end loop;
  execute src;
end $$;
