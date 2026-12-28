-- Personas page (Olivier, 2026-12-28: "Use the same format for the dashboard, the summary, the growth
-- and the personas as Radar"). People of the visible campaigns by campaign and job title, with one
-- example each; the app groups the titles into roles. Read only, never what people wrote.
create function public.campaign_personas() returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,campaign_engine,pg_temp as $$
declare ws uuid:=my_workspace(); begin
  return (with sent as (
    select i.contact_id,count(*) filter (where i.type<>'invite') m,bool_or(i.type='invite') i
      from dispatch_intents i where i.workspace_id=ws and i.status='sent' group by 1
  ), p as (
    select ct.campaign_id,trim(coalesce(ct.title,'')) title,
      trim(concat_ws(' ',ct.first_name,ct.last_name)) name,ct.company,ct.linkedin_public_id slug,
      s.contact_id is not null reached,coalesce(s.i,false) invited,
      coalesce(s.i,false) and ct.connected_at>=ct.invite_sent_at accepted,coalesce(s.m,0) messages,
      exists(select 1 from inbox_messages x where x.contact_id=ct.id and x.direction='in') replied
      from campaign_contacts ct join campaigns c on c.id=ct.campaign_id and not c.hidden
      left join sent s on s.contact_id=ct.id where ct.workspace_id=ws and ct.state<>'removed'
  )
  select coalesce(jsonb_agg(to_jsonb(z)),'[]'::jsonb) from (
    select campaign_id c,title t,count(*)::int n,(count(*) filter (where reached))::int reached,
      (count(*) filter (where invited))::int i,(count(*) filter (where accepted))::int a,
      sum(messages)::int m,(count(*) filter (where replied))::int r,
      (array_agg(jsonb_build_object('name',name,'company',company,'slug',slug)
        order by replied desc,reached desc,name))[1] ex
      from p group by 1,2) z);
end $$;
revoke all on function public.campaign_personas() from public,anon;
grant execute on function public.campaign_personas() to authenticated,service_role;

-- An acceptance counts only when Campaign sent the invitation. People moved from another tool brought
-- their acceptances but not their invitations, which made the acceptance rate read too high.
do $$
declare d text:=pg_get_functiondef('public.campaign_results()'::regprocedure);
  a text:='invite_sent_at is not null and connected_at>=invite_sent_at'; begin
  if array_length(string_to_array(d,a),1)<>3 then raise exception 'campaign_results changed'; end if;
  execute replace(d,a,a||' and exists(select 1 from dispatch_intents di
        where di.contact_id=campaign_contacts.id and di.type=''invite'' and di.status=''sent'')');
end $$;
