// Retired 2026-12-24: it reported one fixed LinkedIn account to every visitor.
// Each workspace now sees its own accounts through campaign_engine_live().
Deno.serve(() => Response.json({ error: 'Retired' }, { status: 410 }));
