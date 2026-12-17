# STATUS — campaign.gershon.ai
Last updated: 2026-12-17

## Done ✅
- ✅ M1 and M2 merged: v2 connection foundation and normalized dry-run engine.
- ✅ Three list types: own Radar (dynamic), CSV (static), Sales Navigator URL (dynamic).
- ✅ M3 built and installed on the Radar database (Olivier's choice for the pilot):
  live lookup, invitation, first message, follow-up through Unipile v2; intent before
  every send; ambiguous outcomes never auto-retried; pilot allow-list of 5 names;
  kill switch and scheduler secret in the database; database limiter on every call.
- ✅ Scheduler: pg_cron jobs campaign-planner (SQL) and campaign-worker (HTTP), every minute.
- ✅ Refusal fix: reason stored on the intent; two refusals in a row pause the sender.
- ✅ First live sends 2026-12-17: AgentDisco 01 (messages to 1st-degree contacts).

## Daily report (2026-12-17) ✅ built, ❌ email key missing
- ✅ `campaign_engine_report()` installed on the Radar database and checked on live data.
- ✅ Endpoint `campaign-daily-report` deployed; preview mode (`send:false`) returns 200.
- ✅ pg_cron job `campaign-daily-report`: weekdays 5:30 PM New York.
- ✅ 8 Node tests for subject, problems and HTML.
- ❌ No email goes out yet: `RESEND_API_KEY` is not set as an Edge Function secret on the
  Radar project. Until then the endpoint answers "Email is not configured".
- Details: docs/DAILY-REPORT.md.

## Campaigns on the engine (2026-12-17)
- AgentDisco 01: running, 5 contacts, messages only.
- Pilot 01 (Radar ICP, 5 prospects): paused; its 5 names are off the allow-list.
  ❌ 2 invitations refused (rate limited); one diagnostic attempt still to run.
- AgentDisco 02: draft, 10 contacts.

## Open ❌
- ❌ Move the engine from Radar to its own Supabase project later.
- ❌ Browser screens for per-contact text/preview; Start button still gated.
- ❌ M4: webhooks, automatic reconcile, reply and acceptance detection, inbox.
- ❌ M5: running-campaign source integration/write-back.
- ❌ M6: production deployment via workflow, login/membership and health verification.
- ❌ M7: Overview dashboard in the app (issue #9).
- ❌ Rotate the Unipile test key in Vault before go-live (Claude).
- ❌ campaign.gershon.ai still serves the Nov 23 build (deploy.yml not dispatched).

## Tests
- Node: `pnpm test` (2 PostgreSQL-only tests run in CI). Deno: `supabase/functions/_tests/`.

## Deploy route
Cloudflare Pages project: gershon-campaign; domain: campaign.gershon.ai.
Use .github/workflows/deploy.yml at M6 only. Server functions: Supabase (Radar project).
No direct uploads or setup commands for Olivier.
