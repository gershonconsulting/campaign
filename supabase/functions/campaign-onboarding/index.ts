/** Collects what a new user's Campaign is prepared from: their website, their own LinkedIn
 * profile and their Sales Navigator leads. It sends nothing and changes no campaign. */
import { createClient } from 'npm:@supabase/supabase-js@2';
import { call, readFirst, UnipileError } from '../_shared/unipile-v2.ts';
import { readSite, WebsiteError } from '../_shared/website.ts';
import { readLeadLists, readLeads, readOwnProfile, SourceError } from '../_shared/onboarding.ts';
const origin = Deno.env.get('APP_ORIGIN') || 'https://campaign.gershon.ai';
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
/** Per workspace and day: LinkedIn allows 100 reads of one kind, and the signals need their share. */
const dailyLimit = { website: 20, linkedin: 20 };
readFirst();

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (req.headers.get('origin') && req.headers.get('origin') !== origin)
    return json({ error: 'Origin not permitted' }, 403);
  try {
    const authorization = req.headers.get('authorization') || '';
    if (!authorization) return json({ error: 'Sign in required' }, 401);
    const db = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { persistSession: false } },
    );
    const {
      data: { user },
      error: authError,
    } = await db.auth.getUser(authorization.replace(/^Bearer /, ''));
    if (authError || !user) return json({ error: 'Invalid sign-in session' }, 401);
    const { data: member } = await db
      .from('campaign_members')
      .select('workspace_id,role')
      .eq('user_id', user.id)
      .single();
    if (!member || !['owner', 'admin'].includes(member.role))
      return json({ error: 'Workspace operator access required' }, 403);
    const ws = member.workspace_id;
    const { action, payload } = await req.json().catch(() => ({}));
    if (!['website', 'profile', 'lists', 'leads'].includes(action))
      return json({ error: 'Unknown action' }, 400);

    const kind = action === 'website' ? 'website' : 'linkedin';
    const event = `onboarding.${kind}`;
    const { count, error: cError } = await db
      .from('campaign_audit')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', ws)
      .eq('event', event)
      .gte('created_at', new Date(Date.now() - 86400000).toISOString());
    if (cError) throw cError;
    if ((count || 0) >= dailyLimit[kind])
      return json({ error: 'This was read many times today. Try again tomorrow.' }, 429);
    const { error: aError } = await db
      .from('campaign_audit')
      .insert({ workspace_id: ws, actor_id: user.id, event });
    if (aError) throw aError;

    // Saved as the signed-in person: the database applies its own rules and limits.
    const mine = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      auth: { persistSession: false },
      global: { headers: { Authorization: authorization } },
    });
    /** Replaces the same document when it is read again. */
    const keep = async (name: string, body: string) => {
      const client = String(payload?.clientId || 'main');
      const old = await mine
        .from('campaign_materials')
        .select('id')
        .eq('client_id', client)
        .eq('name', name);
      if (old.error) throw old.error;
      for (const { id } of old.data) {
        const r = await mine.rpc('campaign_material_remove', { p_id: id });
        if (r.error) throw r.error;
      }
      const r = await mine.rpc('campaign_material_add', {
        p_client: client,
        p_name: name,
        p_body: body,
      });
      // P0001: the database's own sentence, such as the total size of the material.
      if (r.error) throw r.error.code === 'P0001' ? new WebsiteError(r.error.message) : r.error;
    };

    if (action === 'website') {
      const { site, pages, body } = await readSite(String(payload?.url || ''));
      await keep(`Website ${site}`, body);
      return json({ site, pages });
    }

    const { data: workspace, error: wError } = await db
      .from('campaign_workspaces')
      .select('data')
      .eq('id', ws)
      .single();
    if (wError) throw wError;
    const account = (workspace.data.senders || []).find((s: { providerId?: string }) =>
      s.providerId?.startsWith('acc_'),
    )?.providerId;
    if (!account) return json({ error: 'Connect LinkedIn first.' }, 400);
    if (action === 'profile') {
      const { body, slug, name } = await readOwnProfile(call, account);
      if (body.length >= 40) await keep('My LinkedIn profile', body);
      return json({ slug, name });
    }
    if (action === 'lists') return json({ lists: await readLeadLists(call, account) });
    return json(
      await readLeads(call, account, {
        list: String(payload?.list || ''),
        url: String(payload?.url || ''),
      }),
    );
  } catch (error) {
    if (error instanceof WebsiteError || error instanceof SourceError)
      return json({ error: error.message }, 400);
    if (error instanceof UnipileError) {
      console.error('Onboarding provider error', error.status, error.code);
      return error.retryable
        ? json({ error: 'LinkedIn is busy. Try again in a few minutes.' }, 429)
        : json(
            {
              error:
                error.status === 403
                  ? 'This LinkedIn account has no Sales Navigator access. Describe your customers below instead.'
                  : 'LinkedIn could not read this. Try another list.',
            },
            400,
          );
    }
    // Never log the content: it is the client's private material.
    console.error('Onboarding failed', error instanceof Error ? error.name : 'Error');
    return json({ error: 'This could not be read. Try again in a minute.' }, 500);
  }
});
