-- A provider refusal of a send is recorded with its reason, and two refusals in a
-- row pause the sender instead of retrying against a limit. Found in the first
-- pilot (2026-12-17): two invitations were refused with 429 and kept retrying.
alter table campaign_engine.dispatch_intents add column refusal jsonb;

-- Definite "not sent" from the provider (4xx or 429). Stores status, the provider's
-- error code and its own short message (never our request), then releases the intent.
create function public.campaign_engine_dispatch_refused(p_intent uuid,p_status int,p_code text default '',
  p_detail text default '',p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path=pg_catalog,campaign_engine,public,pg_temp as $$
declare i dispatch_intents; streak int; paused boolean:=false; begin
  perform 1 from sender_accounts s join dispatch_intents d on d.sender_account_id=s.id where d.id=p_intent for update of s;
  select * into i from dispatch_intents where id=p_intent for update;
  if i.status is null or i.status not in ('intent','ambiguous') then return jsonb_build_object('released',false); end if;
  update dispatch_intents set refusal=jsonb_build_object('status',p_status,'code',left(coalesce(p_code,''),120),
    'detail',left(coalesce(p_detail,''),300),'at',p_now) where id=i.id;
  perform public.campaign_engine_dispatch_release(p_intent,p_now);
  -- Refusals in a row for this sender: since its last confirmed send, within 24 hours.
  select count(*) into streak from dispatch_intents d where d.sender_account_id=i.sender_account_id
    and d.status='not_sent' and d.refusal is not null and d.created_at>p_now-interval '24 hours'
    and d.created_at>coalesce((select max(x.created_at) from dispatch_intents x
      where x.sender_account_id=i.sender_account_id and x.status='sent'),'-infinity');
  if streak>=2 then
    update sender_accounts set status='paused',paused_reason='provider_refusals'
      where id=i.sender_account_id and status='active';
    paused:=found;
  end if;
  return jsonb_build_object('released',true,'refusals_in_a_row',streak,'sender_paused',paused);
end $$;

revoke all on function public.campaign_engine_dispatch_refused(uuid,int,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.campaign_engine_dispatch_refused(uuid,int,text,text,timestamptz) to service_role;
