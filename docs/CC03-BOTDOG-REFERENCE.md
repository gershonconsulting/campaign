# CC03 US Expansion campaign reference

Audited December 2, 2026 in the authenticated Chrome Work profile. [BotDog campaign 34](https://app.botdog.co/campaigns/489a3445-fdd4-49f7-83b1-843562835b0c/sequence) is a LinkedIn follow-up to a prior email about expanding into the US. It is the reference draft for campaign.gershon.ai. Its audience and cross-channel safeguards need verification before launch.

## Verified in BotDog

- **Draft and audience.** BotDog marked the import and template stages complete and showed 680 contacts, zero in progress, zero invitations, zero messages, zero profile visits and zero replies. The final setup screen had a separate Start campaign button. The audit advanced the setup wizard through the existing Regular selection, then returned to the sequence. No outreach was launched or sent, and no copy, targeting rules, schedules, account limits or integrations were edited.
- **Sender and schedule.** Regular campaign using Olivier Attia’s connected LinkedIn account. The campaign working window was 9 a.m.–6 p.m. Eastern, with scheduling off and no future start or end date enabled. All seven activity days were selected at account level. Priority was on, with “Most of it” selected. BotDog describes that option as about three quarters of each hour’s actions for each applicable action type, with the remainder shared by other campaigns. Account-wide daily caps displayed 40 connection requests, 240 profile visits and 120 messages. BotDog marked 240 profile visits as risky. [Account settings](https://app.botdog.co/settings/account)
- **Invitations.** The note was populated and BotDog counted it as 165/300 characters. The sequence checks for acceptance within 14 days. BotDog separately displayed a 30-day automatic withdrawal setting for pending invitations. [Withdrawal settings](https://app.botdog.co/settings/invitations)
- **Integrations and reporting.** The account Integrations page showed API, Webhooks, AI apps, Slack and Zapier. Its webhook screen said “No Webhooks Configured.” The final setup promised weekly progress reports and Insights offered a downloadable report, conversion funnel, daily/weekly activity and reply breakdown. The draft’s zero counts are the baseline. [BotDog Insights entry point](https://app.botdog.co/campaigns) · [Webhook settings](https://app.botdog.co/settings/integrations/webhooks)

### Sequence and conditions

| Route after profile visit | Configured behavior |
| --- | --- |
| Already connected | Wait 2 days → first LinkedIn message → wait 4 days → second message → wait 7 days → final message. |
| Not connected | Run AI review. On validation, send the invitation note, check for acceptance within 14 days, then on acceptance wait 2 hours → first LinkedIn message → wait 4 days → second message → wait 7 days → final message. |
| Invitation already pending, AI review rejected, or invitation unaccepted at 14 days | The diagram shows an empty branch in each case, with no later action configured. Handling of a later acceptance was unverified. |

The first message on each path permits a new conversation or one where the last LinkedIn message is from Olivier. All four follow-ups require the last LinkedIn message to be the previous message sent by this campaign. The listed conditions refer to LinkedIn conversation history. No email reply condition appeared in the sequence or final setup screen. BotDog’s documented reply webhooks report LinkedIn messages out to other tools. [BotDog LinkedIn reply webhooks](https://www.botdog.co/changelog/get-webhook-alerts-for-messages-from-people-outside-your-campaigns)

AI review runs on the unconnected route only. The saved instructions look for a current founder, owner, CEO, managing director, or relevant senior leader at the imported company. They require the name and company to match, reject clear mismatches and former employees, and request manual review for uncertain matches. The graph exposed Validated and Rejected. A manual-review queue or third runtime outcome was unverified.

### Message content reference

The invitation mentions the earlier email and identifies Olivier. The first message for an existing connection reminds the prospect about the email. The first message after acceptance thanks them for connecting and directs them to that email. The shared second message offers to compare notes on building an initial US pipeline. The shared final message asks for a quick “later” or a referral to the colleague responsible. All seven outbound texts contain `BD32` and reference `olivier@gershonconsulting.com`. The authenticated BotDog account displays `olivier@gershonconsulting.net`.

## Launch blockers and decisions

| Item | What would clear it |
| --- | --- |
| Audience eligibility | Reconcile the 680 contacts to evidence of the original email. Confirm list provenance, identity matches and duplicate handling, and exclude people with missing send evidence, hard bounces or existing suppression flags. A draft count confirms enrollment only. |
| Email replies and opt-outs | Identify the authoritative email mailbox or CRM and match it to each LinkedIn prospect. Recheck replies and opt-outs before each invitation and message, including queued actions. Validate either a prospect-level stop integration or an operational process that can reliably prevent later actions while the campaign runs. External automations were unverified. |
| Sender and copy | Verify that `.com` is the original sender or a monitored reply address. Confirm whether `BD32` is intentionally public and whether current title/company screening should also apply to existing connections. |
| Review and exceptions | Decide who owns uncertain matches and whether already-pending or late-accepting contacts should remain stopped. Agree on a limited pilot cohort, schedule and priority given the 680 contacts and shared account limits. |

## campaign.gershon.ai acceptance criteria

- **Audience and lifecycle.** Store the original source ID, stable LinkedIn identity, original-email evidence and suppression state. Represent existing connection, pending invitation, new invitation, accepted, timed out, rejected, needs review, suppressed, completed and failed as observable outcomes with reasons. Keep the 14-day follow-up cutoff distinct from the account’s 30-day withdrawal policy.
- **Sequence behavior.** Use the two paths, waits and LinkedIn message predicates above. Apply a send-time check for email and LinkedIn replies, opt-outs, blacklists and active conversations as agreed. Cancel eligible queued work when suppression arrives, and hold a prospect for review when identity or email eligibility is unknown. Test late acceptance, an inbound reply between queuing and dispatch, an intervening manual LinkedIn message, duplicate events and a provider timeout with an unknown outcome.
- **Scheduler.** Use timezone-aware scheduling and per-sender shared quotas. Model campaign priority as an explicit allocation setting. Treat the observed BotDog values as reference data. Use policy-approved caps for the pilot. Support an unlaunched draft, explicit Start, pause and a versioned sequence structure once running.
- **Reporting and integrations.** Show contact, invitation, acceptance, message, reply, suppression and exception totals by route and channel. Show “no activity” when a rate has no denominator. Provide per-prospect event history with reasons, an exportable funnel and a weekly progress summary. Use deduplicated email/CRM and LinkedIn events with reconciliation and an auditable link to the source record.
- **No-send verification.** Run fixtures through both successful paths and the three empty branches. Verify pre-existing email replies, opt-outs, bounces, future replies and manual-review holds prevent dispatch. Check the expected working-hour boundaries, sender cap enforcement, draft-only operation and truthful zero-activity reporting before any separately authorized pilot.

The repository documents draft list intake and a dry-run scheduler with timing, limits, deduplication and reply-stop foundations. Live dispatch, reconcile/inbox, list write-back, metrics and deployment remain open in the project status. Exact AI-review behavior would require a product decision because the current README scopes the replacement without AI features. A human review queue can satisfy the underlying approval requirement if chosen. [Project status](../STATUS.md) · [Dry-run engine](M2-ENGINE.md) · [Project scope](../README.md)
