import { createClient } from 'npm:@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk@1';
import {
  type Ask,
  type Material,
  WriterError,
  askKnowledge,
  askMessages,
  askPersonas,
  askPlan,
  askSignals,
  leadGroups,
  readKnowledge,
  readMessages,
  readPersonas,
  readPlan,
  readSignals,
} from '../_shared/writer.ts';

// Proposes texts only. It never edits a campaign, adds a prospect or sends anything.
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
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
const dailyLimit = 40;

async function write(apiKey: string, ask: Ask): Promise<unknown> {
  const client = new Anthropic({ apiKey, timeout: 120_000, maxRetries: 0 });
  const response = await client.beta.messages.create({
    model: 'claude-opus-5-6',
    max_tokens: 16000,
    // A named fallback on purpose: "default" may pick a Fable model, which Olivier rules out.
    betas: ['server-side-fallback-2026-06-01'],
    fallbacks: [{ model: 'claude-opus-4-8' }],
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: ask.schema } },
    system: ask.system,
    messages: [{ role: 'user', content: ask.content }],
  });
  if (response.stop_reason !== 'end_turn') {
    console.error('Writer stopped early', response.stop_reason);
    throw new WriterError('No text could be written this time. Try again.');
  }
  return JSON.parse(response.content.map((b) => (b.type === 'text' ? b.text : '')).join(''));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (req.headers.get('origin') && req.headers.get('origin') !== origin)
    return json({ error: 'Origin not permitted' }, 403);
  try {
    const token = req.headers.get('authorization')?.replace(/^Bearer /, '');
    if (!token) return json({ error: 'Sign in required' }, 401);
    const db = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );
    const {
      data: { user },
      error: authError,
    } = await db.auth.getUser(token);
    if (authError || !user) return json({ error: 'Invalid sign-in session' }, 401);
    const { data: member } = await db
      .from('campaign_members')
      .select('workspace_id,role')
      .eq('user_id', user.id)
      .single();
    if (!member || !['owner', 'admin'].includes(member.role))
      return json({ error: 'Workspace operator access required' }, 403);
    const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
    if (!apiKey) return json({ error: 'Writing from your material is not switched on yet.' }, 503);

    const { action, payload } = await req.json();
    // Asked before offering to draft a campaign: this version is installed and has its key.
    if (action === 'ready') return json({ ready: true });
    if (
      ![
        'draft-knowledge',
        'draft-personas',
        'suggest-signals',
        'write-messages',
        'plan-campaign',
      ].includes(action)
    )
      return json({ error: 'Unknown action' }, 400);
    const { data: workspace, error: wError } = await db
      .from('campaign_workspaces')
      .select('data')
      .eq('id', member.workspace_id)
      .single();
    if (wError) throw wError;
    const data = workspace.data;
    const campaignId = String(payload?.campaignId || '');
    const clientId =
      action === 'write-messages'
        ? data.campaigns.find((c: { id: string }) => c.id === campaignId)?.clientId
        : payload?.clientId;
    const { data: rows, error: mError } = await db
      .from('campaign_materials')
      .select('name,body')
      .eq('workspace_id', member.workspace_id)
      .eq('client_id', String(clientId || ''))
      .order('created_at');
    if (mError) throw mError;
    const materials = rows as Material[];
    const client = String(clientId || '');
    const groups = leadGroups(payload?.groups);
    const choices = payload?.choices && typeof payload.choices === 'object' ? payload.choices : {};
    const ask =
      action === 'write-messages'
        ? askMessages(data, campaignId, materials)
        : action === 'plan-campaign'
          ? askPlan(data, client, String(payload?.description || ''), materials)
          : action === 'draft-personas'
            ? askPersonas(data, client, materials, groups)
            : action === 'suggest-signals'
              ? askSignals(data, client, materials, choices)
              : askKnowledge(data, client, materials);

    const { count, error: cError } = await db
      .from('campaign_audit')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', member.workspace_id)
      .eq('event', 'writer.used')
      .gte('created_at', new Date(Date.now() - 86400000).toISOString());
    if (cError) throw cError;
    if ((count || 0) >= dailyLimit)
      throw new WriterError(`The limit of ${dailyLimit} writing requests a day is reached.`);
    const { error: aError } = await db
      .from('campaign_audit')
      .insert({ workspace_id: member.workspace_id, actor_id: user.id, event: 'writer.used' });
    if (aError) throw aError;

    const answer = await write(apiKey, ask);
    return json(
      action === 'write-messages'
        ? { suggestions: readMessages(data, campaignId, materials, answer) }
        : action === 'plan-campaign'
          ? { plan: readPlan(answer) }
          : action === 'draft-personas'
            ? { personas: readPersonas(answer, groups) }
            : action === 'suggest-signals'
              ? { signals: readSignals(answer) }
              : { draft: readKnowledge(answer) },
    );
  } catch (error) {
    if (error instanceof WriterError) return json({ error: error.message }, 400);
    // Never log the content: it is the client's private material.
    if (error instanceof Anthropic.APIError) console.error('Writer provider error', error.status);
    else console.error('Writer failed', error instanceof Error ? error.name : 'Error');
    return json({ error: 'The text could not be written. Try again in a minute.' }, 500);
  }
});
