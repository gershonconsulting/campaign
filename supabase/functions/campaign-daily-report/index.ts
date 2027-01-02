import { createClient } from 'npm:@supabase/supabase-js@2';
import { html, type Report, subject } from '../_shared/daily-report.ts';

// Daily campaign reports: one with every account for Gershon, and each account's own to the
// addresses its user gave (Settings > Reports). Scheduler-only: same secret as the engine worker.
// Body (all optional): { "day": "YYYY-MM-DD", "send": false, "test": true }. Previews and tests
// only make the report of every account.
const FROM = 'Campaigns by Gershon.AI <alerts@gershon.ai>';
const TO = ['olivier@gershonconsulting.com'];
const CC = ['report@gershonconsulting.com'];

type Target = { workspace: string | null; name: string; emails: string[] };

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const supplied = req.headers.get('x-campaign-cron-secret') || '';
  if (supplied.length < 32) return new Response('Unauthorized', { status: 401 });
  const db = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    {
      auth: { persistSession: false },
    },
  );
  const ok = await db.rpc('campaign_engine_cron_ok', { p_secret: supplied });
  if (ok.error || ok.data !== true) return new Response('Unauthorized', { status: 401 });

  const body = await req.json().catch(() => ({}));
  const scheduled = body?.send !== false && body?.test !== true;
  // The scheduled emails follow each account's Settings > Reports. Previews and tests always run.
  let targets: Target[] = [{ workspace: null, name: '', emails: [] }];
  if (scheduled) {
    const wanted = await db.rpc('campaign_report_targets');
    if (wanted.error) return Response.json({ error: 'Settings unavailable' }, { status: 500 });
    targets = wanted.data as Target[];
    if (!targets.length) return Response.json({ sent: false, reason: 'off in Settings' });
  }
  const day =
    typeof body?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.day) ? body.day : null;
  const test = body?.test === true;
  const key = Deno.env.get('RESEND_API_KEY');

  let sent = 0,
    failed = 0;
  for (const target of targets) {
    const { data, error } = target.workspace
      ? await db.rpc('campaign_account_report', { p_day: day, p_workspace: target.workspace })
      : await db.rpc('campaign_engine_report', { p_day: day });
    if (error || !data) {
      console.error('Campaign daily report: database read failed');
      failed++;
      continue;
    }
    const report = data as Report;
    const mail = {
      subject: subject(report, target.name),
      html: html(report, { test, account: target.name }),
    };
    if (body?.send === false) return Response.json({ sent: false, ...mail });
    if (!key) return Response.json({ error: 'Email is not configured' }, { status: 500 });
    const answer = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        // One scheduled report per account and day, even if the scheduler calls twice.
        'Idempotency-Key': `campaign-daily-report/${report.day}${target.workspace ? `/${target.workspace}` : ''}${test ? `/test-${Date.now()}` : ''}`,
      },
      body: JSON.stringify({
        from: FROM,
        ...(target.workspace ? { to: target.emails } : { to: TO, cc: CC }),
        ...mail,
      }),
    }).catch(() => null);
    // No names, addresses, message bodies or keys in logs.
    console.info('Campaign daily report', { day: report.day, status: answer?.status, test });
    if (answer?.ok) sent++;
    else failed++;
  }
  if (failed) return Response.json({ error: 'Some reports failed', sent, failed }, { status: 502 });
  return Response.json({ sent });
});
