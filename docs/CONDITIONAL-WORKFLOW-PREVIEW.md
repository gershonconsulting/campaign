# Conditional campaign workflows (draft preview)

In an unstarted draft, open **Conditional workflow**. Start blank or choose a derivative of the Botdog reference catalog:

- **Qualified demo follow-up (B03)** — targeting gate, existing-versus-new connection branch, and three follow-up steps. Its waits are 2 hours after acceptance, then 24 and 48 hours. Targeting is a scenario fact, not AI.
- **Existing and new connections (B08)** — both routes lead to the same message. A timed-out invitation leads to a manual review task rather than an unsupported live fallback.
- **Qualification only (B10)** — record a manual review outcome without a simulated invitation or message.

Unlike the observed Botdog window, these v1 derivatives use a 21-day acceptance timeout and never withdraw an invitation automatically. Template action notes are blank for an operator to populate; no third-party copy, results, or contact data is prefilled.

## Test a route

1. Create a draft workflow. Select any condition node to change the facts, AND/OR matching, Yes/No destinations, and optional No-branch wait.
2. In the simulator, set the scenario facts. Unknown branch inputs stop the preview with a prompt; they don't count as No. For the existing/new-connections template, **Already connected = No**, **Invitation accepted within window = Yes** shows the shared message at +2h; change the acceptance answer to **No** to see the +504h manual-review path.
3. Try a timed reply during a delay, a booked meeting, or an already-active account. The preview stops further outreach. A directed positive-reply rule may instead reach an explicitly modeled internal outcome, never an outbound message.

Graphs preserve a separate versioned draft in the campaign snapshot. The original sequence is left intact. The simulator uses elapsed hours only, not holiday calendars, business-day working windows, actual provider timing, or live inbox state. It neither dispatches actions nor creates real activity or updates CRM records. The Start endpoint is still globally disabled and the UI also blocks starting a conditional draft. There is no database migration and no provider change in this slice.

The feature is intentionally not branded as a live Botdog replacement. Production use needs a canonical code/deploy branch, approved provider commissioning, persistent per-prospect state, event identity and routing, idempotency, working-hours/quotas, risk checks, audited integration, and separate acceptance tests for live dispatch. The existing #7 real-list changes are an independent dependency of this stacked branch. Do not merge directly into docs-only main or infer production functionality from an HTTP 200.
