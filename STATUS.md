# STATUS — campaign.gershon.ai
Last updated: 2026-12-24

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

## Client workspaces and M4 detection (2026-12-24) ✅ built and tested (PR #20), ❌ not installed or deployed
- ✅ One workspace per client; one LinkedIn account belongs to exactly one workspace.
- ✅ "Connect LinkedIn account" links the account to that workspace (screen + engine).
- ✅ Start / Pause / Resume / Archive in the app act on the sending engine. Unsupported steps
  (InMail, reactions, company invites, A/B, scheduled start) are refused, never approximated.
- ✅ "Stop all sending" in Settings really stops that workspace. New workspaces start stopped.
- ✅ Replies and acceptances: `campaign-reconcile` polls; follow-ups re-check the chat first.
- ✅ `campaign_members.radar_owner` links a login to its Radar account when emails differ.
- ✅ Inbox shows replies found on LinkedIn; answering happens in LinkedIn.
- Likely cause of the refused invitations on 2026-12-17: another campaign (notes signed BD32)
  sends 23–37 invitations a day from Olivier's own account.
- ❌ Overview, Contacts and Reports still read the browser draft.

## Radar campaigns out of Botdog (2026-12-24) ❌ drafts ready, not started
- ✅ Drafts on the engine: "Radar Prospects — invitation + 3 messages" (add2f055) and
  "Radar Bridges — invitation only" (cf3f022a). Texts copied word for word from Botdog 26.
- ✅ Left out: anyone Botdog invited, connected, stopped or skipped, and 1st-degree contacts.
- ❌ Migration 202612240002_campaign_radar_feed.sql (after 202612240001): invitation-only start,
  lookups paced by daily limits, no message to people already connected, Radar feed every
  10 minutes into the running campaign, best grade first. Not installed.
- ✅ 202612240001 installed 2026-12-24. ❌ 202612240002 not installed (approval card timed out twice);
  rewritten without its temporary helper function, so it deletes nothing.
- Cutover order: install 202612240002 and the reconcile function; unschedule
  radar-botdog-push; in Botdog pause "Profile Visit" and "Send Invitation" on 26 and 28 (messages
  stay on); start both drafts; run campaign_engine_radar_feed().
- Engine waits are whole days: Botdog's "2 hours" before message 1 is "at once" here.
- Pending invitations are not withdrawn automatically (Botdog did after 30 days).

## Daily report (2026-12-17) ✅ built, ❌ email key missing
- ✅ `campaign_engine_report()` installed on the Radar database and checked on live data.
- ✅ Endpoint `campaign-daily-report` deployed; preview mode (`send:false`) returns 200.
- ✅ pg_cron job `campaign-daily-report`: weekdays 5:30 PM New York.
- ✅ 8 Node tests for subject, problems and HTML.
- ❌ No email goes out yet: `RESEND_API_KEY` is not set as an Edge Function secret on the
  Radar project. Until then the endpoint answers "Email is not configured".
- Details: docs/DAILY-REPORT.md.

## Live screens (2026-12-18) ✅ deployed, sign-in ready for Olivier to test
- ✅ `campaign_engine_live()`: read-only, signed-in workspace members only, own workspace
  only, no prospect names or message texts. Installed on the Radar database.
- ✅ Campaigns screen: "Live on LinkedIn" table (status, progress, invitations, messages).
- ✅ LinkedIn accounts screen: real sender card (today's counts, limits, working hours).
- ✅ Tests: tests/live.test.ts (helpers + the function in in-memory PostgreSQL).
- ✅ Deployed 2026-12-18 to campaign.gershon.ai (zip from deploy/build, Cloudflare upload);
  the site now opens on the sign-in screen (connected workspace, no demo data).
- ✅ Login olivier@gershonconsulting.com created (owner), approved by Olivier 2026-12-17.
- ✅ Supabase Auth redirect addresses: https://campaign.gershon.ai and /**.
- ✅ Sign-in link email delivered 2026-12-18 03:25 UTC; function checked as his user
  (4 campaigns, 38 messages). ❌ Post-login screens not yet seen in a browser.
- ❌ Supabase Site URL is still http://localhost:3000; public sign-up is still enabled
  (no access without a `campaign_members` row).
- LinkedIn account behind the sender: olivier@attia.com.
- ❌ Overview, Contacts, Inbox and Reports still read the browser draft, not the engine.

## Public home page (2026-12-18) ✅ live
- ✅ `src/Home.tsx`: visitors who are not signed in see the home page; "Sign in" opens the
  sign-in form (`#signin` opens it directly). Signed-in users go straight to the app.
- ✅ Structure follows Botdog's home page (hero, problem, 3 steps, features, account safety,
  FAQ, final call); own copy and Gershon design. No Radar mention (Olivier: Campaign is a
  separate application). No pricing, testimonials, logos or numbers: none exist yet.
- ✅ Deployed 2026-12-18 from a359dc6 (zip on deploy/build, Cloudflare upload) and checked
  live: home page shown, sign-in button present, no Radar mention.
- ✅ tests/home.test.ts. ❌ Copy describes acceptance-based waits and the daily report email,
  which depend on M4 and on the missing email key.

## Campaigns on the engine (2026-12-17, end of day)
- AgentDisco 01 / 02 / 03: completed; 38 messages sent, 0 send errors, 1 lookup failed.
- Pilot 01 (Radar ICP, 5 prospects): paused; 0 invitations sent (refused, rate limited);
  ❌ one diagnostic attempt still to run; its 5 names are off the allow-list.
- ❌ Close-out pending: sending still on, message limit 40 (back to 20), pilot mode off.

## Open ❌
- ❌ Move the engine from Radar to its own Supabase project later.
- ❌ Browser screens for per-contact text/preview.
- ❌ M4 rest: webhooks, automatic resolution of ambiguous sends, replying from the app.
- ❌ M5: running-campaign source integration/write-back.
- ❌ M6: production deployment via workflow, login/membership and health verification.
- ❌ M7: Overview dashboard in the app (issue #9).
- ❌ Rotate the Unipile test key in Vault before go-live (Claude).

## Tests
- Node: `pnpm test` (2 PostgreSQL-only tests run in CI). Deno: `supabase/functions/_tests/`.

## Deploy route
Cloudflare Pages project: gershon-campaign; domain: campaign.gershon.ai.
Use .github/workflows/deploy.yml at M6 only. Server functions: Supabase (Radar project).
No direct uploads or setup commands for Olivier.
