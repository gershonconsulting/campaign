-- Rates one person who replied every two minutes. Read-only on LinkedIn.
-- Two minutes leaves most of the shared limit of 8 calls a minute to sending.
select cron.schedule('campaign-rating','*/2 * * * *',$job$
  select net.http_post(
    url := (select rtrim(decrypted_secret,'/') from vault.decrypted_secrets where name='campaign_engine_base_url')||'/campaign-rating',
    headers := jsonb_build_object('Content-Type','application/json','x-campaign-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name='campaign_engine_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$job$);
