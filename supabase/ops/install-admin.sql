-- Run once after migration 202701010001. Opens the Admin page for the owner logins of Gershon
-- Consulting (Olivier's two logins). To remove someone: delete their row.
insert into campaign_engine.platform_admins(user_id)
select m.user_id from public.campaign_members m join public.campaign_workspaces w on w.id=m.workspace_id
where w.name='Gershon Consulting' and m.role='owner'
on conflict do nothing;
