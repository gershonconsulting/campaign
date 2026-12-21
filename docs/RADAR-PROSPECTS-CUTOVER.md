# Radar Prospects migration

## Live baseline observed December 2, 2026

[Campaign 26](https://app.botdog.co/campaigns/343b1a9b-be69-4a09-bc4c-ccedd0d73a8c/sequence) was running. The campaign list linked to [a Sales Navigator saved lead list](https://www.linkedin.com/sales/lists/people/7487413017358397440?sortCriteria=CREATED_TIME&sortOrder=DESCENDING). That link verifies which list was attached. How Radar populates it, its sync cadence, and any additional intake are unverified. The campaign had no priority flag or scheduled dates set in the controls inspected. Campaign working hours and timezone were unverified.

Insights showed 5,391 contacts, 3,323 in progress, 481 invitations, 192 accepted, 466 messages, 29 replies and 5,191 visits. The campaign row showed 130 already connected and four pending invitations. These are point-in-time aggregates. Reply insights exclude replies before August 14, 2026.

The nine-stage sequence visits the profile and exits immediately if already connected or an invitation is pending. Otherwise it sends an invitation with an empty note, checks for acceptance within 14 days, waits two hours, sends message 1, waits one day, sends message 2, waits one day, and sends message 3. The unaccepted branch ends. All three messages allow a new LinkedIn conversation or one where the latest message is from the sender. The invitation UI separately reported automatic withdrawal after 30 days. The copy uses first-name fallback `there` and current-company fallback `yours`. This sequence has no AI review stage.

## Required before taking over

1. Verify whether the saved list itself should remain authoritative or whether Radar owns a direct equivalent. Compare stable LinkedIn IDs and review the intake cadence and write-back behavior. Neither source should enroll existing contacts again.
2. Securely snapshot individual prospect state, including LinkedIn identity, sender, connection and invitation status, next step, next eligible time, last sent message, reply status, suppression, and completed or failed reason. Aggregate counts cannot recover queue state. Reconcile live LinkedIn activity that arrived after export. Hold any contact with incomplete state for review.
3. Validate the live campaign sender, timezone, working days, quotas, invite aging, linked prospect sync, reply handling, and exact variable mapping. The current workspace renders the sequence as a draft, while its execution and active-list intake are uncommissioned. Confirm every case in a dry run before connecting production execution.
4. Agree on the cutover time. Pause the legacy campaign and intake, take a final delta, reconcile actions that may already be in flight, verify zero double-enrollment and current suppressions, then authorize the replacement. Keep a sender-level stop and an action ledger for rollback. Resume the legacy campaign only after reconciling any actions taken by the replacement.

The audit left the live campaign running. No prospect identities or conversation history were copied and no outreach was sent by the replacement.
