-- Marketing material: the text of the documents a client's messages are written from.
-- Only the text is kept, never the file. Members read; owners and admins add or remove.
create table public.campaign_materials (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.campaign_workspaces(id) on delete cascade,
  client_id text not null,
  name text not null check (length(name) between 1 and 160),
  body text not null check (length(body) between 40 and 60000),
  chars int generated always as (length(body)) stored,
  created_at timestamptz not null default now()
);
create index campaign_materials_client on public.campaign_materials(workspace_id,client_id);
alter table public.campaign_materials enable row level security;
create policy materials_read on public.campaign_materials for select to authenticated using (
  workspace_id in (select workspace_id from public.campaign_members where user_id=auth.uid()));
revoke all on public.campaign_materials from anon,authenticated;
grant select on public.campaign_materials to authenticated;
grant all on public.campaign_materials to service_role;

create function public.campaign_material_add(p_client text,p_name text,p_body text) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare ws uuid; added uuid;
begin
  select workspace_id into ws from campaign_members where user_id=auth.uid() and role in ('owner','admin');
  if ws is null then raise exception 'Workspace operator access required.' using errcode='42501'; end if;
  -- One at a time per workspace, so two uploads cannot pass the limit together.
  perform 1 from campaign_workspaces where id=ws for update;
  if (select coalesce(sum(chars),0) from campaign_materials where workspace_id=ws and client_id=p_client)+length(p_body)>200000 then
    raise exception 'The material is over 200,000 characters in total. Remove a document first.';
  end if;
  insert into campaign_materials(workspace_id,client_id,name,body)
    values(ws,p_client,left(btrim(p_name),160),p_body) returning id into added;
  return added;
end $$;
create function public.campaign_material_remove(p_id uuid) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  delete from campaign_materials where id=p_id and workspace_id in(
    select workspace_id from campaign_members where user_id=auth.uid() and role in ('owner','admin'));
  if not found then raise exception 'Document not found.'; end if;
end $$;
revoke all on function public.campaign_material_add(text,text,text),public.campaign_material_remove(uuid) from public,anon;
grant execute on function public.campaign_material_add(text,text,text),public.campaign_material_remove(uuid) to authenticated;
