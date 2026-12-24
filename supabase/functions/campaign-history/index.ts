import { createClient } from 'npm:@supabase/supabase-js@2';
import { syncHistory } from '../_shared/history.ts';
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
    return Response.json(await syncHistory(rpc));
  } catch {
    console.error('Campaign history sync failed');
    return Response.json({ error: 'History sync failed' }, { status: 500 });
  }
});
