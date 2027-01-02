# Daily campaign report

A feature of campaign.gershon.ai itself (not a Claude scheduled task).

- **What**: one dashboard email per weekday, 5:30 PM New York: sending status, four KPI
  tiles (invitations sent, messages sent, invitations accepted, replies; today / 7 days /
  all time, with acceptance and reply rates), one row per campaign, a 7-day trend, the
  day's sends, and a "to check" box (sending off, sender paused, refusals, unknown
  outcomes, late actions, errors).
- **To**: olivier@gershonconsulting.com, cc report@gershonconsulting.com.
- **Subject** (Gershon standard): `Campaigns by Gershon.AI - Gershon Consulting - Daily
  report Dec 17 - 3 messages · 0 invitations · 0 acceptances · 0 replies`, with `⚠ N items
  to check · ` first when there is a problem.

## Parts
- `public.campaign_engine_report(p_day date)`: read-only SQL, service role only
  (migration `202612170004_campaign_daily_report.sql`). Days are New York calendar days.
- `public.campaign_account_report(p_day date, p_workspace uuid)`: the same report for one account
  (migration `202701010040_campaign_client_reports.sql`). Change both together.
- `supabase/functions/_shared/daily-report.ts`: pure renderer (subject, problems, HTML).
- `supabase/functions/campaign-daily-report`: endpoint. POST with the scheduler header
  `x-campaign-cron-secret`. Body, all optional: `{"day":"YYYY-MM-DD","send":false,"test":true}`.
  `send:false` returns subject and HTML without sending. One email per day (idempotency key).
- Scheduler: pg_cron job `campaign-daily-report`, `30 * * * *`, which only calls the
  endpoint when it is 17:xx on a weekday in New York (no daylight-saving edit needed).

## On or off
Settings > Reports > "Email me the daily report" (`settings.digest`). The scheduled call sends
only when it is Yes in a workspace; `send:false` and `test:true` ignore it.

## Email key
The endpoint sends through Resend and needs `RESEND_API_KEY` as an Edge Function secret
on the project that hosts the engine. Without it the endpoint answers
`Email is not configured` and sends nothing.

## Limits
- Acceptances and replies stay at 0 until M4 (webhooks and reply detection) is live.
- The SQL function was verified on the live database; it has no PostgreSQL CI test yet.

## Tests
`node --experimental-transform-types --test tests/daily-report.test.ts` (8 tests: subject
standard, problem list, escaping of database text, rates, New York times, empty day).
