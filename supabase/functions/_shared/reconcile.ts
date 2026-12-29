import {
  findChatId,
  getAccount,
  listChats,
  listMessages,
  listRelations,
  UnipileError,
} from './unipile-v2.ts';

type Rpc = (name: string, args?: Record<string, unknown>) => Promise<any>;
type Messaged = {
  id: string;
  provider_id: string;
  /** Missing for someone who connected and was never messaged by us. */
  chat_id?: string;
  since: string;
  checked: string | null;
};
type Message = {
  id: string;
  is_sender: boolean;
  timestamp: string;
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
 * LinkedIn; message texts are never passed on or stored. Every call takes a token from the shared limiter; when the window is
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
      const chat = c.chat_id || chatOf(c)?.id || (await findChatId(account, c.provider_id));
      const page = chat ? await listMessages(account, chat) : { data: [] };
      const reply = firstReply(page.data as Message[], c.since);
      if (reply) {
        await rpc('campaign_engine_reply', {
          p_contact: c.id,
          p_chat: chat,
          p_message: reply.id,
          p_at: reply.timestamp,
        });
        replies++;
      }
      await rpc('campaign_engine_checked', { p_contacts: [c.id] });
      checked++;
    };
    // People who accepted an invitation and were never messaged come first: only this
    // check can see that they wrote back.
    const messaged = [...(watch.connected || []), ...watch.messaged] as Messaged[];
    // Conversations that moved recently, straight from the inbox.
    const chats = (await listChats(account)).data as {
      id: string;
      user_id?: string;
      last_message_timestamp?: string;
    }[];
    const chatOf = (c: Messaged) =>
      chats.find((x) => (c.chat_id && x.id === c.chat_id) || x.user_id === c.provider_id);
    const moved = messaged.filter((c) =>
      chats.some(
        (x) =>
          (x.id === c.chat_id || x.user_id === c.provider_id) &&
          Date.parse(x.last_message_timestamp || '') > Date.parse(c.checked || c.since),
      ),
    );
    // Everyone else once a week, one per run: the provider allows 100 such reads a day,
    // shared with people reading conversations.
    const quiet = messaged.find(
      (m) =>
        !moved.includes(m) && !(Date.parse(m.checked || '') > Date.now() - 7 * 24 * 60 * 60 * 1000),
    );
    for (const c of [...moved.slice(0, 5), ...(quiet ? [quiet] : [])]) await check(c);
  } catch (error) {
    // A full limiter window is normal. Everything saved so far stays saved.
    if (!(error instanceof UnipileError)) throw error;
    if (error.status !== 429)
      console.error('Campaign reconcile provider error', error.status, error.code);
  }
  return { sender, checked, replies, accepted };
}
