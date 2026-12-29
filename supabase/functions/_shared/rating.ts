import { ASK, keywordVerdict } from './pulse/decline-rules.js';
import { isSocialPleasantry } from './pulse/social-rules.js';
import { readConversation, type Line, type Target } from './conversation.ts';
import { UnipileError } from './unipile-v2.ts';

export type Level = 'High' | 'Medium' | 'Low';
/** A fixed list, also enforced by the database: a reason can never quote a message. */
export type Reason =
  'interested' | 'replied' | 'declined' | 'later' | 'away' | 'selling' | 'greeting' | 'unreadable';
export type Rating = { interest: Level | null; reason: Reason };

// Pulse's collector (extension 1.21.0): deferrals and out-of-office messages.
const AWAY =
  /time off|out of office|on vacation|on holiday|on leave|\bo\.?o\.?o\b|limited (internet|connectivity|access)|get back to you|at a later time|currently (traveling|travelling|away)|en cong[ée]|en vacances|\babsent|je reviens vers vous/i;
// Pulse's collector: the words that make interest High. Whole words here, because
// "call" was also found in "basically" and "oui" in "Louis".
const KEEN =
  /(?<!\p{L})(int[ée]ress\p{L}*|oui|calls?|discut\p{L}*|rendez|meetings?|volontiers|avec plaisir)(?!\p{L})/iu;

// Added for Campaign: real replies that Pulse's keywords alone rated Medium.
const MORE_NO =
  /(can(no|')?t|unable to) help|not something (we|i)|(ne (peux|pouvons) pas|peux pas) (vous |t.)?aider/i;
const MORE_LATER =
  /too (early|soon)|trop t[ôo]t|within (a|the next) (few|couple of)? ?(weeks|months)|(stay|keep) in (contact|touch)|restons en contact|(j.?y|je vais y|nous y) (penser|r[ée]fl[ée]ch)/i;
const MORE_KEEN =
  /(?<!\p{L})(interested|sounds (good|great|interesting)|happy to|would (love|like) to|let'?s (talk|chat|meet|connect|speak|schedule)|tell me more|more (info|information|details)|(send|share|forward) (me|us|over|the|your|more)|(could|can|would) you (please )?(send|share|tell|explain)|how much|pricing|one[- ]?pager|en savoir plus|envoyez|envoie|proposes?-tu|proposez-vous|plaisir d.[ée]changer|disponible|calendly|zoom)(?!\p{L})/iu;

/** Interest shown by one reply, with Pulse's rules. */
export function interestOf(text: string): Rating {
  const snippet = text.replace(/[’‘]/g, "'").trim(); // the rules use straight apostrophes
  if (!snippet) return { interest: 'Medium', reason: 'replied' }; // a file or a reaction
  if (isSocialPleasantry({ snippet })) return { interest: 'Low', reason: 'greeting' };
  const verdict = keywordVerdict({ snippet });
  if (verdict)
    return {
      interest: 'Low',
      reason: ({ pitch: 'selling', decline: 'declined', later: 'later' } as const)[
        verdict as 'pitch' | 'decline' | 'later'
      ],
    };
  // As in Pulse, a refusal next to a real ask is not a refusal.
  if (!ASK.test(snippet)) {
    if (MORE_NO.test(snippet)) return { interest: 'Low', reason: 'declined' };
    if (MORE_LATER.test(snippet)) return { interest: 'Low', reason: 'later' };
    if (AWAY.test(snippet)) return { interest: 'Low', reason: 'away' };
  }
  return KEEN.test(snippet) || MORE_KEEN.test(snippet)
    ? { interest: 'High', reason: 'interested' }
    : { interest: 'Medium', reason: 'replied' };
}

/** Like Pulse, the last thing they wrote decides, whether or not we answered since. */
export function rateConversation(messages: Line[]): Rating {
  const last = messages.filter((m) => !m.mine).at(-1);
  return last ? interestOf(last.text) : { interest: null, reason: 'unreadable' };
}

type Rpc = (name: string, args?: Record<string, unknown>) => Promise<any>;
/** 'botdog' is only the stored name for people from the earlier campaigns. */
type Next = Target & { workspace: string; source: 'campaign' | 'botdog'; id: string };

/**
 * Rates one person who replied, by reading the conversation on LinkedIn. The words are read,
 * rated and forgotten: only the level and the reason are passed to the database.
 */
export async function rateNext(rpc: Rpc, { read = readConversation } = {}) {
  let rated = 0;
  const next: Next | null = await rpc('campaign_rating_next');
  if (!next) return { rated };
  const who = { p_workspace: next.workspace, p_source: next.source, p_id: next.id };
  try {
    // The thread id is kept before the messages are read: after a refusal, the
    // next try does not spend two more calls of the daily limit to find it.
    const { messages } = await read(next, async (chat) => {
      if (next.source === 'botdog')
        await rpc('campaign_conversation_found', {
          p_workspace: next.workspace,
          p_id: next.id,
          p_chat: chat,
        });
    });
    const { interest, reason } = rateConversation(messages);
    await rpc('campaign_rating_save', { ...who, p_interest: interest, p_reason: reason });
    rated++;
  } catch (error) {
    if (!(error instanceof UnipileError)) throw error;
    // A full window: a later run. Anything else: tomorrow, so nobody blocks the list.
    if (error.status === 429) await rpc('campaign_rating_release', who);
    console.error('Campaign rating provider error', error.status, error.code, error.detail || '');
  }
  return { rated };
}
