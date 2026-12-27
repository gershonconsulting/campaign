-- Ideal customers suggested from the member's own Sales Navigator "Recommended Leads", which
-- Radar reads once a week. Same ownership rule as campaign_radar_status. Only what describes
-- a kind of customer leaves the database: no name, company, profile address or LinkedIn id.
create function public.campaign_persona_leads() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare owner text; mail text; owners text[]; saved jsonb; people jsonb;
begin
  if not exists(select 1 from campaign_members where user_id=auth.uid()) then
    raise exception 'No Campaign workspace membership.' using errcode='42501'; end if;
  select radar_owner into owner from campaign_members where user_id=auth.uid();
  if owner is null then
    select lower(email) into mail from auth.users where id=auth.uid() and email_confirmed_at is not null;
    select array_agg(owner_key) into owners from users where email=mail and owner_key is not null;
    if array_length(owners,1)=1 then owner:=owners[1]; end if;
  end if;
  if owner is null then return jsonb_build_object('connected',false,'at',null,'leads','[]'::jsonb); end if;
  begin
    select value::jsonb into saved from config where owner_key=owner and key='recommended_leads';
  exception when invalid_text_representation then saved:=null;
  end;
  if jsonb_typeof(saved->'leads')='array' then
    select jsonb_agg(jsonb_build_object('title',l->>'title','industry',l->>'industry',
      'size',l->>'size','geo',l->>'geo')) into people
      from (select l from jsonb_array_elements(saved->'leads') l limit 500) x;
  end if;
  return jsonb_build_object('connected',true,'at',saved->>'at','leads',coalesce(people,'[]'::jsonb));
end $$;
revoke all on function public.campaign_persona_leads() from public,anon;
grant execute on function public.campaign_persona_leads() to authenticated;
