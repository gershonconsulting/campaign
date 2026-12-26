import { createClient } from 'npm:@supabase/supabase-js@2';
import { rateNext } from '../_shared/rating.ts';
// Scheduler-only. Same check as the other Campaign programs: the secret lives in Vault.
Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const supplied = req.headers.get('x-campaign-cron-secret') || '';
  if (supplied.length < 32) return new Response('Unauthorized', { status: 401 });
  const db = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false } },
  );
  const rpc = async (name: string, args: Record<string, unknown> = {}) => {
    const { data, error } = await db.rpc(name, args);
    if (error) throw new Error('Engine database operation failed');
    return data;
  };
  try {
    if ((await rpc('campaign_engine_cron_ok', { p_secret: supplied })) !== true)
      return new Response('Unauthorized', { status: 401 });
  } catch {
    return new Response('Unauthorized', { status: 401 });
  }
  try {
    const { linkedin, most } = await req.json().catch(() => ({}));
    return Response.json(
      await rateNext(rpc, { linkedin: linkedin !== false, most: Math.min(Number(most) || 10, 60) }),
    );
  } catch {
    console.error('Campaign rating failed');
    return Response.json({ error: 'Rating failed' }, { status: 500 });
  }
});
