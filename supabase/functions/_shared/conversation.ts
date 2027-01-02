import { findChatId, getUser, listMessages, UnipileError } from './unipile-v2.ts';

export type Target = { account: string; chat: string | null; slug: string };
export type Line = { mine: boolean; at: string; text: string; files: number };

type ProviderMessage = {
  is_sender?: boolean;
  timestamp?: string;
  text?: string;
  attachments?: unknown[];
  is_event?: boolean;
  is_deleted?: boolean;
};

/** What was written, oldest first. Nothing else from the provider is passed on. */
export function lines(messages: ProviderMessage[]): Line[] {
  return messages
    .filter((m) => !m.is_event && !m.is_deleted && Date.parse(m.timestamp || ''))
    .map((m) => ({
      mine: m.is_sender === true,
      at: m.timestamp!,
      text: String(m.text || ''),
      files: Array.isArray(m.attachments) ? m.attachments.length : 0,
    }))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** The existing one-to-one conversation with a person, or null. Read-only. */
async function findChat(account: string, slug: string): Promise<string | null> {
  try {
    return await findChatId(account, (await getUser(account, slug)).id);
  } catch (e) {
    if (e instanceof UnipileError && e.status === 404) return null;
    throw e;
  }
}

/** Reads one conversation from LinkedIn now. The caller stores the chat id at most, never the words. */
export async function readConversation(
  t: Target,
  /** Called before the messages are read, so a refused read does not search again. */
  found?: (chat: string) => PromiseLike<unknown>,
) {
  const chat = t.chat || (await findChat(t.account, t.slug));
  if (!chat) return { chat: null, messages: [] };
  if (!t.chat) await found?.(chat);
  return {
    chat,
    messages: lines((await listMessages(t.account, chat, 40)).data as ProviderMessage[]),
  };
}
