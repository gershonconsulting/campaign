-- Rates one person who replied, 30 times a day. Read-only on LinkedIn.
-- Unipile allows 100 requests a day for each kind of request, shared with the
-- reply check, sending and people reading; one new person takes one of each of three kinds.
select cron.schedule('campaign-rating','10,40 9-23 * * *',$job$
  select net.http_post(
    url := (select rtrim(decrypted_secret,'/') from vault.decrypted_secrets where name='campaign_engine_base_url')||'/campaign-rating',
    headers := jsonb_build_object('Content-Type','application/json','x-campaign-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name='campaign_engine_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$job$);
