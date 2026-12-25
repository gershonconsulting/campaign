-- Rates one person who replied, twice every five minutes. Read-only on LinkedIn.
-- Minutes 0, 1, 5, 6... stay clear of the reply check, which uses the whole
-- shared limit of 8 calls a minute at about minutes 3, 8, 13...
select cron.schedule('campaign-rating','0-59/5,1-59/5 * * * *',$job$
  select net.http_post(
    url := (select rtrim(decrypted_secret,'/') from vault.decrypted_secrets where name='campaign_engine_base_url')||'/campaign-rating',
    headers := jsonb_build_object('Content-Type','application/json','x-campaign-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name='campaign_engine_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$job$);
