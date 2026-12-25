/** Shows one LinkedIn conversation to a person with follow-up access. Read-only:
 * nothing is sent, and no message text is stored or logged. */
import { createClient } from 'npm:@supabase/supabase-js@2';
import { findChat, readConversation } from '../_shared/conversation.ts';
import { UnipileError } from '../_shared/unipile-v2.ts';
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
    const { source, id, find } = await req.json();
    const { data: target, error } = await db.rpc('campaign_conversation_target', {
      p_user: user.id,
      p_source: String(source || ''),
      p_id: String(id || ''),
    });
    if (error)
      return error.code === '42501'
        ? json({ error: 'You no longer have access to these follow-ups.' }, 403)
        : json({ error: 'The conversation could not be loaded.' }, 500);
    if (!target) return json({ error: 'This person is not in the follow-ups.' }, 404);
    // `find` only asks which thread it is, for the link to LinkedIn: no message is read.
    const { chat, messages } =
      find === true
        ? { chat: target.chat || (await findChat(target.account, target.slug)), messages: [] }
        : await readConversation(target);
    if (chat && !target.chat && source === 'botdog')
      await db.rpc('campaign_conversation_found', {
        p_workspace: target.workspace,
        p_id: String(id),
        p_chat: chat,
      });
    return json(find === true ? { chat } : { messages });
  } catch (error) {
    if (error instanceof UnipileError && error.status === 429)
      return json(
        { error: 'LinkedIn is busy.', retry: Math.min(error.retryAfterSeconds || 20, 60) },
        429,
      );
    console.error(
      'Conversation request failed',
      error instanceof UnipileError
        ? `${error.status} ${error.code}`
        : error instanceof Error
          ? error.name
          : 'Error',
    );
    return json(
      { error: 'LinkedIn did not return this conversation. Try again in a minute.' },
      502,
    );
  }
});
