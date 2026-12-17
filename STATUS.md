# STATUS — campaign.gershon.ai
Last updated: 2026-12-17

## Done ✅
- ✅ M1 and M2 merged: v2 connection foundation and normalized dry-run engine.
- ✅ App no longer seeds fictional campaigns, contacts, sender cards, inbox or activity.
- ✅ Real local imports/drafts survive cleanup; simulated delivery history is removed.
- ✅ No simulated local Start/Reply success or invented sender health scores.
- ✅ Three list types: own Radar (dynamic), CSV (static), Sales Navigator URL (dynamic).
- ✅ Dynamic draft lists refresh hourly and append new matches without duplicates.
- ✅ CSV mapping controls/cards: red when unmapped, green when mapped; text labels too.
- ✅ Intake: ownership checks, shared provider limiter, source leases and revision checks.
- ✅ Local: 54 Node tests passed; 2 multi-connection tests run separately in PostgreSQL CI.
- ✅ Two mocked server tests pass; production build passes.

## Pilot 01 (2026-12-17) ❌ no invitation sent yet
- ✅ Engine installed on the Radar database (3 M3 migrations); worker function deployed.
- ✅ Scheduler: pg_cron jobs campaign-planner (SQL) and campaign-worker (HTTP), every minute.
- ✅ 5 Radar prospects loaded and allow-listed (Olivier's OK); 5 live lookups succeeded.
- ❌ Two invitations refused by the provider with 429, reason not recorded; sending switched off.
- ✅ Fix: refusal reason stored on the intent; two refusals in a row pause the sender.
- ❌ Next: one diagnostic attempt to read the reason, then decide.

## Open ❌
- ❌ Rev## M3 (2026-12-17) ✅ built, ❌ not yet deployed
- ✅ Live lookup, invitation, first message and follow-up through Unipile v2.
- ✅ Dispatch intent committed before every send; ambiguous outcomes never auto-retried.
- ✅ Pilot mode: 5-name allow-list enforced in the database, separate from the kill switch.
- ✅ Per-contact text per step, and an exact-text preview that sends nothing.
- ✅ List → engine campaign intake with dedup across campaigns.
- ✅ Every provider call goes through the database limiter.
- ✅ Kill switch and scheduler secret live in the database (no dashboard setting).
- ✅ Tests: 80 Node passed (2 PostgreSQL-only skipped locally), 8 Deno passed, build passes.

## Open ❌
- ❌ Move the engine from Radar to its own Supabase project later (Olivier chose Radar for the pilot).
- ❌ Pilot: Olivier approves 5 names and texts; then kill switch on for the pilot only.
- ❌ Browser screens for per-contact text/preview; Start button still gated.
- ❌ Browser verification of mapping colours (file chooser session expired).
- ❌ M4: webhooks, automatic reconcile, reply detection, inbox, reconnect click-through.
- ❌ M5: running-campaign source integration/write-back, metrics and daily report.
- ❌ M6: production deployment via workflow, login/membership and health verification.
- ❌ Rotate the Unipile test key in Vault before go-live (Claude).

mits
- Confirmed by Olivier: own Radar account; hourly refresh adds new matching prospects.
- List intake currently accepts drafts only; real data never enters the simulation engine.
- No production migration, deployment, provider request, invitation or message in this change.
- Browser Start/Reply stay gated; pilot runs server-side. No follow-ups before M4.
- Details: docs/M3-LIVE-ENGINE.md, docs/REAL-CAMPAIGN-LISTS.md. Existing bundle size warning remains.

## Deploy route
Cloudflare Pages project: gershon-campaign; domain: campaign.gershon.ai.
Use .github/workflows/deploy.yml at M6 only. No direct uploads or setup commands for Olivier.
