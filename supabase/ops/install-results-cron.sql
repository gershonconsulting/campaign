-- Results of earlier campaigns, read from Botdog every 15 minutes. Read-only.
select cron.schedule('campaign-history','*/15 * * * *',$job$
  select net.http_post(
    url := (select rtrim(decrypted_secret,'/') from vault.decrypted_secrets where name='campaign_engine_base_url')||'/campaign-history',
    headers := jsonb_build_object('Content-Type','application/json','x-campaign-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name='campaign_engine_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
$job$);
