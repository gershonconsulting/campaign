# M3 — Live sending engine

M3 lets the engine send real LinkedIn invitations and messages through Unipile v2. Nothing in this change sends by itself: no migration was applied, nothing was deployed and no provider request was made while building it.

## Three locks before anything is sent

1. **Live sender record.** A sender is `dry_run` or `live`. A live sender must carry a real `acc_…` account id; a dry-run sender can never carry one. Dry-run and live counters and identities stay separate.
2. **Kill switch.** `sending_enabled` in the database (`campaign_engine.engine_settings`), off by default. The claim itself refuses live work while it is off, whatever the worker asks. `CAMPAIGN_SENDING_ENABLED=false` on the function is an extra emergency brake; the environment alone can never switch sending on. The scheduler secret is checked against the Vault secret `campaign_engine_cron_secret`, so no dashboard setting is needed.
3. **Pilot mode** (on by default, stored in the database, independent of the kill switch). The allow-list holds at most 5 named contacts. A live campaign cannot start unless every contact is on it, a contact off the list is never claimed, and the last gate before a send refuses it again.

## How one send works

`claim` → `dispatch_begin` → provider request → `dispatch_confirm`

- `dispatch_begin` rechecks sender status, working hours, the daily cap, the pilot list and the text, counts the send, and commits a **dispatch intent** before the worker receives anything to send. One open intent per action is enforced by a unique index.
- Provider answered 2xx → `dispatch_confirm` records the invitation or chat id.
- Provider answered 4xx or 429 → definitely not sent → `dispatch_release`, then the M2 retry rules (429 waits, 403 on a message returns to the invite path, other 4xx fail the contact).
- Every definite refusal is stored on the intent (`refusal`: status, provider code, the provider's own short message). Two refusals in a row for a sender, with no confirmed send between them, pause that sender (`paused_reason = provider_refusals`) until someone resumes it.
- Timeout, network failure, 5xx, or a worker crash after the intent → **ambiguous**. The action is never retried by itself: the contact is paused with "Ambiguous provider outcome; reconcile before retry". After checking LinkedIn, `dispatch_confirm` (it was sent) or `dispatch_release` (it was not) resolves it. Automatic reconciliation arrives with M4.
- Lookups and visits are reads: they finish through `campaign_engine_complete` with the provider's real identity and network distance, and are safe to retry.

Every provider request takes a token from the single database limiter (8 per rolling 60 seconds): queue actions at claim time, list reads through `campaign_list_reserve_provider`, and all other calls (status, hosted auth, account checks) inside the Unipile client, which fails closed if the limiter is unreachable.

## Lists, per-person text and preview

- `campaign_engine_create_campaign` and `campaign_engine_import_contacts` turn a prospect list (Sales Navigator, CSV or Radar rows) into a draft engine campaign. Contacts are deduplicated on the LinkedIn public id, and anyone already in another campaign of the workspace is skipped. Provider-id deduplication at lookup time still applies.
- Each contact can carry its own text per step (`step_overrides`, keyed by step position). It is validated at start (300 characters and no link for invitations).
- `campaign_engine_preview` returns the exact text each contact would receive at each step, without sending.

## Not in M3

- Webhooks, automatic reconcile, reply detection and the inbox (M4). Until then a pilot sequence should be an invitation plus one message, with no later follow-ups.
- The browser screens for per-person text and preview, and the Start button (still gated). The pilot is run server-side by Claude after Olivier approves names and texts.
- A live "visit" is a profile read; it is not guaranteed to appear as a profile view on LinkedIn.

## Validation

- `tests/engine-live.test.ts` — 12 database scenarios on the real migrations (PGlite): intent idempotency and crash recovery, allow-list, kill switch, per-contact text, intake dedup, daily cap, limiter.
- `supabase/functions/_tests/live_test.ts` — the worker against a fake provider: routes, definite refusal, ambiguous outcomes, no message text or credential in logs.
- `tests/engine-db.test.ts` now applies the M3 migration on top of M2, so all M2 guarantees are re-proven (also on PostgreSQL 16 in CI).
