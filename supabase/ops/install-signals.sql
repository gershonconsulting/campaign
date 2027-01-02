-- Olivier's own signals (2026-12-27, "This is for me. Implement it."): every signal on the list he
-- was shown, with US expansion strongest. Only his workspace; other users choose in the menu.
insert into campaign_engine.signal_choices(workspace_id,choices)
select workspace_id,'{"us_hiring":{"weight":3},"us_office":{"weight":3},"us_trade_show":{"weight":3},
  "new_job":{"weight":1},"promoted":{"weight":1},"headcount_growth":{"weight":1},"funding":{"weight":1},"new_leader":{"weight":1},
  "viewed_you":{"weight":1},"follows_you":{"weight":1},"reacted":{"weight":1},
  "posted":{"weight":1},"shared_connection":{"weight":1},"past_colleague":{"weight":1}}'::jsonb
from (select distinct workspace_id from public.campaign_members where radar_owner='xTVW0K1qKi') w
on conflict (workspace_id) do nothing;

-- One page of one Sales Navigator search per run, 20 runs a day (Unipile allows 100 a day for
-- this kind of request; Radar reads the same LinkedIn account).
select cron.schedule('campaign-signals','20,50 13-22 * * *',$job$
  select net.http_post(
    url := (select rtrim(decrypted_secret,'/') from vault.decrypted_secrets where name='campaign_engine_base_url')||'/campaign-signals',
    headers := jsonb_build_object('Content-Type','application/json','x-campaign-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name='campaign_engine_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$job$);
