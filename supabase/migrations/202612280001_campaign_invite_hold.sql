-- LinkedIn's invitation limit ("You have reached the limit for relation requests")
-- blocks invitations only. It used to drop the person (failed) and, twice in a row,
-- pause the account, messages included. Now the first such refusal holds every
-- invitation of that account for 24 hours, people keep their place, and messages go on.
-- "Two refusals in a row within 24 hours pause the account" is unchanged.
-- Found 2026-12-28: 3 refusals from 8:30, 7 messages stopped.
alter table campaign_engine.sender_accounts add column invites_hold_until timestamptz;

create function campaign_engine.invite_limit(p_status int,p_code text) returns boolean language sql immutable
set search_path=pg_catalog,pg_temp as $$ select coalesce(p_status=403 and p_code='provider/usage_limit_reached',false) $$;
revoke all on function campaign_engine.invite_limit(int,text) from public,anon,authenticated;

-- Small edits to the installed functions; each must match exactly once.
do $$ declare f text; src text; e text[]; begin
  foreach f in array array['campaign_engine.claim_m3(timestamptz,boolean)',
    'public.campaign_engine_dispatch_refused(uuid,int,text,text,timestamptz)',
    'campaign_engine.retry_m2(uuid,uuid,int,text,int,timestamptz)'] loop
    src:=pg_get_functiondef(f::regprocedure);
    e:=case
      when f like '%claim_m3%' then array['if (a.type=''invite'' and usage.invites_sent>=s.daily_invite_limit) or',
        'if a.type=''invite'' and s.invites_hold_until>p_now then
      update campaign_actions set scheduled_for=next_window(s.id,s.invites_hold_until) where id=a.id; continue;
    end if;
    if (a.type=''invite'' and usage.invites_sent>=s.daily_invite_limit) or']
      when f like '%refused%' then array['-- Refusals in a row for this sender',
        'if i.type=''invite'' and invite_limit(p_status,p_code) then
    update sender_accounts set invites_hold_until=next_window(id,p_now+interval ''24 hours'') where id=i.sender_account_id;
    update campaign_actions a set scheduled_for=greatest(a.scheduled_for,s.invites_hold_until) from sender_accounts s
      where s.id=i.sender_account_id and a.sender_account_id=s.id and a.type=''invite'' and a.status=''pending'';
  end if;
  -- Refusals in a row for this sender']
      else array['elsif p_status>=500 and a.attempts<3 then',
        'elsif a.type=''invite'' and invite_limit(p_status,p_code) then
    update campaign_actions set status=''pending'',claim_token=null,claimed_at=null,error=''Invitation limit reached'',
      scheduled_for=(select greatest(invites_hold_until,p_now) from sender_accounts where id=a.sender_account_id) where id=a.id;
  elsif p_status>=500 and a.attempts<3 then'] end;
    if length(src)-length(replace(src,e[1],''))<>length(e[1]) then
      raise exception '% changed; review this migration',f;
    end if;
    execute replace(src,e[1],e[2]);
  end loop;
end $$;
