import { getAccount, listChats, listMessages, listRelations, UnipileError } from './unipile-v2.ts';

type Rpc = (name: string, args?: Record<string, unknown>) => Promise<any>;
type Messaged = {
  id: string;
  provider_id: string;
  chat_id: string;
  since: string;
  checked: string | null;
};
type Message = {
  id: string;
  is_sender: boolean;
  timestamp: string;
  text?: string;
  is_event?: boolean;
};

/** First message the prospect wrote after ours, if any. */
export function firstReply(messages: Message[], since: string): Message | undefined {
  return messages
    .filter(
      (m) => m.is_sender === false && !m.is_event && Date.parse(m.timestamp) > Date.parse(since),
    )
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))[0];
}

/**
 * Finds replies and accepted invitations for one LinkedIn account. Read-only on
 * LinkedIn. Every call takes a token from the shared limiter; when the window is
 * full the run simply stops and the next one carries on.
 */
export async function reconcile(rpc: Rpc) {
  const watch = await rpc('campaign_engine_watch');
  if (!watch) return { checked: 0 };
  const { account, sender } = watch as { account: string; sender: string };
  let replies = 0,
    accepted = 0,
    checked = 0;
  try {
    const info = await getAccount(account);
    const healthy = info.status === 'running' && info.is_locked === false;
    await rpc('campaign_engine_health', {
      p_sender: sender,
      p_health: healthy ? 'connected' : info.is_locked ? 'locked' : info.status || 'unknown',
    });
    if (!healthy) return { sender, healthy };

    const invited = new Map<string, string>(
      watch.invited.map((c: { id: string; provider_id: string }) => [c.provider_id, c.id]),
    );
    if (invited.size) {
      // Newest connections first; an acceptance older than this page was seen by an earlier run.
      const relations = await listRelations(account);
      for (const r of relations.data) {
        const contact = invited.get(r.id) || invited.get(r.user?.id || '');
        if (!contact) continue;
        await rpc('campaign_engine_event', {
          p_contact: contact,
          p_type: 'accepted',
          p_event_id: `accepted:${contact}`,
        });
        accepted++;
      }
    }

    const check = async (c: Messaged) => {
      const page = await listMessages(account, c.chat_id);
      const reply = firstReply(page.data as Message[], c.since);
      if (reply) {
        await rpc('campaign_engine_reply', {
          p_contact: c.id,
          p_chat: c.chat_id,
          p_message: reply.id,
          p_text: reply.text || '',
          p_at: reply.timestamp,
        });
        replies++;
      }
      await rpc('campaign_engine_checked', { p_contacts: [c.id] });
      checked++;
    };
    const messaged = watch.messaged as Messaged[];
    // Conversations that moved recently, straight from the inbox.
    const chats = (await listChats(account)).data as {
      id: string;
      user_id?: string;
      last_message_timestamp?: string;
    }[];
    const moved = messaged.filter((c) =>
      chats.some(
        (x) =>
          (x.id === c.chat_id || x.user_id === c.provider_id) &&
          Date.parse(x.last_message_timestamp || '') > Date.parse(c.checked || c.since),
      ),
    );
    // Then everyone else in turn, least recently checked first.
    for (const c of [...moved, ...messaged.filter((m) => !moved.includes(m))].slice(0, 5))
      await check(c);
  } catch (error) {
    // A full limiter window is normal. Everything saved so far stays saved.
    if (!(error instanceof UnipileError)) throw error;
    if (error.status !== 429)
      console.error('Campaign reconcile provider error', error.status, error.code);
  }
  return { sender, checked, replies, accepted };
}
