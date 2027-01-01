# The Gershon dashboard standard

Olivier, 2027-01-01: "The 3D graph and display for the dashboard of campaign should be the norm for ALL dashboard of ALL our platform dashboards and summaries."

Every dashboard and summary page, existing or new, has:

1. **Raised tiles** that lift when pointed at, and **numbers that count up** to their value.
2. **A dial** next to a percentage, with the target marked on it when there is one.
3. **Bars, columns and charts that grow** when they appear.
4. **One colour scale**: green from the target, orange from half of it, red under that (`src/tone.ts`). Blue = no target, no verdict. Never invent a target to get a colour. A platform that already has its own thresholds keeps them.
5. Everything stands still with "reduce motion", and always ends on exactly the figure the platform calculated.

Campaign has its own React graphs (`src/Graphs.tsx`). Every other platform uses `ga-dash.js` from this folder: **this is the master copy**, change it here and copy it unchanged.

- Plain pages: `<script src="/ga-dash.js?v=1.0.0" data-tile=".kpi" data-value=".kpi-value" data-grow=".bar>span" data-rise=".bars>div"></script>`, after Chart.js and before the page's own code.
- Next.js: `<GaDash />` once, then `data-ga-tile`, `data-ga-value`, `data-ga-grow`, `data-ga-rise` on the elements. It starts after React has taken over the page.
- Verdict: `data-ga-target="30"`, `data-ga-tone="good|near|bad"`, or the CSS variable `--ga-fill`.

Emails cannot move: they use the colours only.

In place: Radar, Finance, NexaShare, Linalysis, Pulse, Client, Sales, Report, Task, Social, Publish, Social Tracking, Talking Points, Events, Company, QR Networking, Expenses, dash.gershon.ai.
In the code, waiting for a release: Gauge and Tools (manual upload in Cloudflare), CRM and Harvey (server update).
No dashboard, so not concerned: Welcome (form), Optirelais.
