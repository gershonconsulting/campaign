import { createClient } from 'npm:@supabase/supabase-js@2';
import { html, type Report, subject } from '../_shared/daily-report.ts';

// Daily campaign report. Scheduler-only: same secret header as the engine worker.
// Body (all optional): { "day": "YYYY-MM-DD", "send": false, "test": true }
const FROM = 'Campaigns by Gershon.AI <alerts@gershon.ai>';
const TO = ['olivier@gershonconsulting.com'];
const CC = ['report@gershonconsulting.com'];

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
  // The scheduled email follows Settings > Reports. Previews and tests always run.
  if (body?.send !== false && body?.test !== true) {
    const wanted = await db
      .from('campaign_workspaces')
      .select('id')
      .eq('data->settings->>digest', 'true')
      .limit(1);
    if (wanted.error) return Response.json({ error: 'Settings unavailable' }, { status: 500 });
    if (!wanted.data.length) return Response.json({ sent: false, reason: 'off in Settings' });
  }
  const day =
    typeof body?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.day) ? body.day : null;
  const { data, error } = await db.rpc('campaign_engine_report', { p_day: day });
  if (error || !data) {
    console.error('Campaign daily report: database read failed');
    return Response.json({ error: 'Report data unavailable' }, { status: 500 });
  }
  const report = data as Report;
  const test = body?.test === true;
  const mail = { subject: subject(report), html: html(report, { test }) };
  if (body?.send === false) return Response.json({ sent: false, ...mail });

  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return Response.json({ error: 'Email is not configured' }, { status: 500 });
  const sent = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      // One scheduled report per day, even if the scheduler calls twice.
      'Idempotency-Key': `campaign-daily-report/${report.day}${test ? `/test-${Date.now()}` : ''}`,
    },
    body: JSON.stringify({ from: FROM, to: TO, cc: CC, ...mail }),
  });
  // No names, message bodies or keys in logs.
  console.info('Campaign daily report', { day: report.day, status: sent.status, test });
  if (!sent.ok)
    return Response.json({ error: 'Email provider refused', status: sent.status }, { status: 502 });
  return Response.json({ sent: true, day: report.day, subject: mail.subject });
});
