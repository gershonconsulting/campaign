/** Emails one Campaign invitation, when the platform administrator presses Send. Every read and
 * write runs as the signed-in person, so the database refuses anyone else. */
import { createClient } from 'npm:@supabase/supabase-js@2';
import { inviteHtml, inviteProblem, type Invitation } from '../_shared/invite.ts';
const origin = Deno.env.get('APP_ORIGIN') || 'https://campaign.gershon.ai';
const FROM = 'Olivier Attia, Campaign by Gershon.AI <campaign@gershon.ai>';
const REPLY_TO = 'olivier@gershonconsulting.com';
const cors = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  Vary: 'Origin',
};
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (req.headers.get('origin') && req.headers.get('origin') !== origin)
    return json({ error: 'Origin not permitted' }, 403);
  const authorization = req.headers.get('authorization') || '';
  if (!authorization) return json({ error: 'Sign in required' }, 401);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { persistSession: false },
    global: { headers: { Authorization: authorization } },
  });
  const admin = await db.rpc('campaign_is_admin');
  if (admin.error || admin.data !== true)
    return json({ error: 'Only the platform administrator can send invitations.' }, 403);
  const { action, payload } = await req.json().catch(() => ({}));
  const key = Deno.env.get('RESEND_API_KEY');
  if (action === 'ready') return json({ ready: !!key });
  if (action !== 'send') return json({ error: 'Unknown action' }, 400);
  if (!key) return json({ error: 'Email is not configured.' }, 500);

  const id = String(payload?.id || ''),
    subject = String(payload?.subject || '').trim(),
    text = String(payload?.text || ''),
    attempt = String(payload?.attempt || '');
  if (!/^[0-9a-f-]{36}$/.test(attempt)) return json({ error: 'Open the invitation again.' }, 400);
  const found = await db.rpc('campaign_admin_invitation', { p_id: id });
  if (found.error) return json({ error: 'The invitation could not be read.' }, 500);
  const person = found.data as Invitation | null;
  if (!person) return json({ error: 'This person has already signed in.' }, 409);
  if (!person.email) return json({ error: 'Enter their email address first.' }, 400);
  const link = `${origin}/?invite=${person.token}`,
    problem = inviteProblem(subject, text, link);
  if (problem) return json({ error: problem }, 400);

  const sent = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      // A second click on the same invitation window never sends a second email.
      'Idempotency-Key': `campaign-invite/${id}/${attempt}`,
    },
    body: JSON.stringify({
      from: FROM,
      to: [person.email],
      reply_to: REPLY_TO,
      subject,
      text,
      html: inviteHtml(text, link),
    }),
  });
  // No names, addresses, links or keys in logs.
  console.info('Campaign invitation', { status: sent.status });
  if (!sent.ok) return json({ error: 'The email was refused, so nothing was sent.' }, 502);
  const marked = await db.rpc('campaign_admin_invitation_sent', { p_id: id });
  if (marked.error) console.error('Campaign invitation sent but not marked');
  return json({ sent: true });
});
