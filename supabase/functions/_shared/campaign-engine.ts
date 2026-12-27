import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  findChatId,
  getUser,
  listMessages,
  sendInChat,
  sendInvitation,
  sharedConnections,
  startChat,
  UnipileError,
} from './unipile-v2.ts';
import { firstReply, reconcile } from './reconcile.ts';

type Rpc = (name: string, args?: Record<string, unknown>) => Promise<any>;
type Claimed = {
  id: string;
  claim_token: string;
  type: 'lookup' | 'visit' | 'invite' | 'message' | 'reply';
  mode: 'dry_run' | 'live';
  account?: string;
  public_id?: string;
};
// The claim already took this action's token from the database limiter.
const RESERVED = { reserved: true };

/** Scheduler-only endpoints. A separate secret is not a user's Supabase token. */
export function engineHandler(task: 'planner' | 'worker' | 'reconcile') {
  return async (req: Request): Promise<Response> => {
    if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
    const supplied = req.headers.get('x-campaign-cron-secret') || '';
    if (supplied.length < 32) return new Response('Unauthorized', { status: 401 });
    const db = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { persistSession: false } },
    );
    const rpc: Rpc = async (name, args = {}) => {
      const { data, error } = await db.rpc(name, args);
      if (error) throw new Error('Engine database operation failed');
      return data;
    };
    try {
      // The scheduler secret lives in Vault (the cron jobs read the same one). An
      // Edge Function secret CAMPAIGN_CRON_SECRET, if set, is used instead.
      const expected = Deno.env.get('CAMPAIGN_CRON_SECRET');
      const authorised = expected
        ? expected.length >= 32 && (await equalSecret(expected, supplied))
        : (await rpc('campaign_engine_cron_ok', { p_secret: supplied })) === true;
      if (!authorised) return new Response('Unauthorized', { status: 401 });
    } catch {
      return new Response('Unauthorized', { status: 401 });
    }
    try {
      if (task === 'reconcile') return Response.json(await reconcile(rpc));
      // Kill switch: the database setting (default off), which the claim itself
      // also enforces. CAMPAIGN_SENDING_ENABLED=false is an extra emergency brake.
      const config = await rpc('campaign_engine_config');
      const live =
        config?.sending_enabled === true && Deno.env.get('CAMPAIGN_SENDING_ENABLED') !== 'false';
      if (task === 'planner') {
        const planned = await rpc('campaign_engine_plan');
        return Response.json({ mode: live ? 'live' : 'dry_run', planned });
      }
      const results: { id: string; type: string; mode: string; outcome: string }[] = [];
      // Each claim uses the database limiter and a fenced, per-sender lease.
      // A bounded loop finishes well inside the function execution deadline.
      for (let i = 0; i < 8; i++) {
        const action: Claimed | null = await rpc('campaign_engine_claim', { p_live: live });
        if (!action) break;
        const outcome =
          action.mode === 'live'
            ? await dispatchLive(rpc, action)
            : (await rpc('campaign_engine_complete', {
                  p_action: action.id,
                  p_token: action.claim_token,
                }))
              ? 'simulated'
              : 'released';
        results.push({ id: action.id, type: action.type, mode: action.mode, outcome });
      }
      // No bodies, prospect details, credentials or raw provider errors in logs.
      console.info('Campaign worker', { live, actions: results.length });
      return Response.json({ mode: live ? 'live' : 'dry_run', actions: results });
    } catch {
      console.error('Campaign engine database operation failed');
      return Response.json({ error: 'Engine database operation failed' }, { status: 500 });
    }
  };
}

/**
 * One live action. Reads (lookup, visit) are safe to retry. Writes (invite,
 * message) follow intent → send → confirm, and are NEVER retried unless the
 * provider gave a definite "not sent" answer.
 */
export async function dispatchLive(rpc: Rpc, action: Claimed): Promise<string> {
  const claim = { p_action: action.id, p_token: action.claim_token };
  const retry = (error: unknown) => {
    const known = error instanceof UnipileError;
    return rpc('campaign_engine_retry', {
      ...claim,
      p_status: known ? error.status : 503,
      p_code: known ? error.code : 'network',
      p_retry_seconds: (known && error.retryAfterSeconds) || null,
    });
  };
  if (!action.account) throw new Error('Engine database operation failed');
  if (action.type === 'lookup' || action.type === 'visit') {
    try {
      const user = await getUser(action.account, action.public_id!, RESERVED);
      if (typeof user.id !== 'string' || !user.id)
        throw new UnipileError(404, 'provider/not_found', 'Profile has no provider identity.');
      await rpc('campaign_engine_complete', {
        ...claim,
        p_result: {
          provider_id: user.id,
          network_distance: user.specifics?.network_distance || 'UNKNOWN',
          shared_connections: sharedConnections(user),
        },
      });
      return 'done';
    } catch (error) {
      if (error instanceof Error && error.message === 'Engine database operation failed')
        throw error;
      await retry(error);
      return 'retry';
    }
  }
  const send = await rpc('campaign_engine_dispatch_begin', claim);
  if (!send?.intent) return `refused:${send?.refused || 'unknown'}`;
  // Never write to someone who already answered: look at the conversation first.
  // Before the first message that means anything written since our invitation; the
  // messages are read only when a conversation exists. Nothing has been sent yet,
  // so any failure here releases the send.
  const since = send.chat_id ? send.since : send.type !== 'invite' && send.invited;
  if (since) {
    try {
      const chat = send.chat_id || (await findChatId(send.account, send.provider_id));
      const page = chat ? await listMessages(send.account, chat) : { data: [] };
      const reply = firstReply(page.data as any[], since);
      if (reply) {
        await rpc('campaign_engine_dispatch_release', { p_intent: send.intent });
        await rpc('campaign_engine_reply', {
          p_contact: send.contact_id,
          p_chat: chat,
          p_message: reply.id,
          p_at: reply.timestamp,
        });
        return 'replied';
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'Engine database operation failed')
        throw error;
      await rpc('campaign_engine_dispatch_release', { p_intent: send.intent });
      await retry(error);
      return 'retry';
    }
  }
  // The intent is committed. From here a crash or timeout is "ambiguous".
  let result: Record<string, unknown>;
  try {
    if (send.type === 'invite') {
      const sent = await sendInvitation(
        send.account,
        send.provider_id,
        send.text || undefined,
        RESERVED,
      );
      result = { invite_id: sent.id };
    } else if (send.chat_id) {
      const sent = await sendInChat(send.account, send.chat_id, send.text, RESERVED);
      result = { chat_id: send.chat_id, message_id: sent.message_id || sent.id };
    } else {
      const sent = await startChat(send.account, send.provider_id, send.text, RESERVED);
      result = { chat_id: sent.chat_id, message_id: sent.message_id };
    }
  } catch (error) {
    // The provider answered and refused (4xx, 429): definitely not sent.
    if (error instanceof UnipileError && error.status >= 400 && error.status < 500) {
      // Recorded with the provider's reason; two refusals in a row pause the sender.
      await rpc('campaign_engine_dispatch_refused', {
        p_intent: send.intent,
        p_status: error.status,
        p_code: error.code,
        p_detail: error.detail || '',
      });
      await retry(error);
      return 'not_sent';
    }
    // Timeout, network failure or 5xx: it may have been sent. Do not retry.
    await rpc('campaign_engine_dispatch_ambiguous', { p_intent: send.intent });
    return 'ambiguous';
  }
  try {
    await rpc('campaign_engine_dispatch_confirm', { p_intent: send.intent, p_result: result });
  } catch {
    // Sent, but recording it failed. The open intent blocks any second send and
    // the planner turns it into "ambiguous" for reconciliation.
    return 'sent_unrecorded';
  }
  return 'sent';
}

async function equalSecret(a: string, b: string) {
  const encode = new TextEncoder();
  const [x, y] = await Promise.all(
    [a, b].map(
      async (value) => new Uint8Array(await crypto.subtle.digest('SHA-256', encode.encode(value))),
    ),
  );
  let mismatch = 0;
  for (let i = 0; i < x.length; i++) mismatch |= x[i] ^ y[i];
  return mismatch === 0;
}
