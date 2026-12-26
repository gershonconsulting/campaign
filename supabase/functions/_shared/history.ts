/** Copies results of earlier campaigns from Botdog's API. Read-only: only GET.
 * The campaign's own sequence is copied; what people wrote is never requested nor stored. */
type Rpc = (name: string, args?: Record<string, unknown>) => Promise<any>;
type Get = (path: string, key: string) => Promise<any>;
const STATUS: Record<string, string> = {
  CREATED: 'draft',
  ACTIVE: 'running',
  PAUSED: 'paused',
  ERROR: 'paused',
  COMPLETED: 'completed',
  ARCHIVED: 'archived',
};

export class BotdogError extends Error {
  status: number;
  constructor(status: number) {
    super(`Botdog answered ${status}`);
    this.status = status;
  }
}
export const botdogGet: Get = async (path, key) => {
  const r = await fetch(`https://api.botdog.co/v1/${path}`, {
    headers: { 'x-api-key': key },
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new BotdogError(r.status);
  return r.json();
};

/** linkedin.com/in/jos%C3%A9?x -> josé */
export function profileSlug(url: string): string {
  const raw = /linkedin\.com\/in\/([^/?#\s]+)/i.exec(url || '')?.[1] || '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Botdog answers at most 90 days at a time. */
export function slices(from: string, to: string, days = 85): [string, string][] {
  const out: [string, string][] = [];
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  for (let t = Date.parse(from); t <= Date.parse(to); t += days * 86400000)
    out.push([iso(t), iso(Math.min(t + (days - 1) * 86400000, Date.parse(to)))]);
  return out;
}

const KINDS: Record<string, string> = {
  PROFILE_VISIT: 'visit',
  SEND_INVITATION: 'invite',
  WAIT_FOR_INVITATION_RESPONSE: 'acceptance',
  SEND_MESSAGE: 'message',
  SEND_INMAIL: 'inmail',
};
// The path most people follow comes first; the others are shown under their own title.
const MAIN = ['is_not_connected', 'invitation_accepted', 'validated', 'is_connected'];
const PATHS: Record<string, string> = {
  is_connected: 'Already connected',
  is_pending: 'Invitation already pending',
  is_not_connected: 'Not connected',
  expired: 'Invitation not accepted',
  rejected: 'Rejected by the review',
};

/** Botdog's step graph -> a readable list: the main path, then each other path. */
export function sequenceSteps(graph: any) {
  const nodes = new Map<number, any>((graph?.steps || []).map((s: any) => [s.id, s]));
  const seen = new Set<number>(),
    out: Record<string, unknown>[] = [],
    queue: { id: number | null; path: string; hours: number }[] = [
      { id: graph?.firstStep ?? null, path: '', hours: 0 },
    ];
  while (queue.length) {
    let { id, path, hours } = queue.shift()!;
    while (id != null && nodes.has(id) && !seen.has(id)) {
      seen.add(id);
      const node = nodes.get(id),
        m = node.metadata || {};
      if (node.stepType === 'SLEEP')
        hours +=
          (Number(m.value) || 0) *
          ({ MINUTES: 1 / 60, DAYS: 24, WEEKS: 168 }[m.unit as string] ?? 1);
      else {
        const type = KINDS[node.stepType] || 'other';
        out.push({
          type,
          hours: type === 'acceptance' ? Math.round((m.waitTimeInMs || 0) / 3600000) : hours,
          text: String(m.message || '').trim(),
          ...(m.subjectLine ? { subject: String(m.subjectLine) } : {}),
          ...(type === 'other' ? { label: String(node.label || node.stepType) } : {}),
          ...(m.documentIds?.length ? { attachment: true } : {}),
          ...(path ? { path } : {}),
        });
        if (type !== 'acceptance') hours = 0;
      }
      if (node.choice) {
        const open = Object.entries(node.choice as Record<string, number | null>)
          .filter(([, to]) => to != null)
          .sort(([a], [b]) => (MAIN.indexOf(a) + 1 || 99) - (MAIN.indexOf(b) + 1 || 99));
        for (const [key, to] of open.slice(1))
          queue.push({ id: to, path: PATHS[key] || key.replace(/_/g, ' '), hours });
        id = open[0]?.[1] ?? null;
      } else id = node.next ?? null;
    }
  }
  return out;
}

/** Where each conversation is: Botdog's chat id and the LinkedIn account it belongs to.
 * The answer also holds the last message; only the two ids are kept. */
async function syncChats(rpc: Rpc, get: Get, workspace: string, key: string) {
  const ids = (await rpc('campaign_history_chats_due', { p_workspace: workspace })) as string[];
  if (!ids.length) return 0;
  const names = new Map<string, string>(
    ((await get('users', key)) as any[]).map((u) => [u.id, u.name]),
  );
  let saved = 0;
  // Botdog allows 120 of these a minute.
  for (let i = 0; i < ids.length; i += 5) {
    const found = await Promise.all(
      ids.slice(i, i + 5).map(async (id) => {
        try {
          const l = await get(`leads/${encodeURIComponent(id)}`, key);
          return {
            id,
            chat: l.chatId || '',
            sender_id: l.senderUserId ?? null,
            sender: names.get(l.senderUserId) ?? null,
          };
        } catch (error) {
          // Deleted in Botdog: asked again tomorrow, so nobody blocks the list.
          if (error instanceof BotdogError && error.status === 404) return { id, chat: '' };
          throw error;
        }
      }),
    );
    saved += await rpc('campaign_history_chats_save', { p_workspace: workspace, p_chats: found });
  }
  return saved;
}

export async function syncHistory(rpc: Rpc, get: Get = botdogGet, today = new Date()) {
  const until = today.toISOString().slice(0, 10);
  let updated = 0,
    replies = 0,
    waiting = 0,
    chats = 0;
  for (const { workspace, key } of await rpc('campaign_history_sources')) {
    try {
      const list = (await get('campaigns', key)) as any[];
      const due = (await rpc('campaign_history_list', {
        p_limit: 5, // Botdog allows 30 analytics requests a minute
        p_workspace: workspace,
        p_campaigns: list.map((c) => ({
          id: c.id,
          name: String(c.name).trim(),
          status: STATUS[c.status] || 'paused',
          created_at: c.createdAt,
        })),
      })) as { id: string; from: string }[];
      waiting += due.length;
      for (const c of due) {
        try {
          const { statistics: s } = await get(`campaigns/${c.id}/statistics`, key);
          const days: any[] = [];
          for (const [from, to] of slices(c.from, until))
            days.push(
              ...(
                await get(`analytics/daily?campaignId=${c.id}&startDate=${from}&endDate=${to}`, key)
              ).data,
            );
          await rpc('campaign_history_save', {
            p_workspace: workspace,
            p_campaign: c.id,
            p_stats: {
              contacts: s.totalLeadCount,
              in_progress: s.totalLeadsInProgress,
              skipped: s.totalLeadsSkipped,
              invites: s.invitationsSent,
              accepted: s.invitationsAccepted,
              messages: s.messagesSent,
              replies: s.messagesReplied,
              visits: s.profileVisits,
            },
            p_daily: days.map((d: any) => ({
              date: d.date,
              invites: d.invitationsSent,
              accepted: d.invitationsAccepted,
              messages: d.messagesSent,
              replies: d.messagesReplied,
            })),
          });
          await rpc('campaign_history_steps', {
            p_workspace: workspace,
            p_campaign: c.id,
            p_steps: sequenceSteps(await get(`campaigns/${c.id}/sequence`, key)),
          });
          updated++;
        } catch (error) {
          // One campaign that fails must not hide the others; a full window stops them all.
          if (!(error instanceof BotdogError)) throw error;
          console.error('Campaign history provider error', error.status);
          if (error.status === 429) break;
        }
      }
      let cursor = '';
      for (let page = 0; page < 20; page++) {
        const r = await get(
          `leads?replied=true&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
          key,
        );
        const people = r.data
          .filter((l: any) => l.repliedAt && l.campaignId && profileSlug(l.linkedinProfile))
          .map((l: any) => ({
            id: l.id,
            campaign: l.campaignId,
            name: l.name,
            company: l.company,
            title: l.job,
            slug: profileSlug(l.linkedinProfile),
            at: l.repliedAt,
          }));
        if (people.length)
          replies += await rpc('campaign_history_replies', {
            p_workspace: workspace,
            p_people: people,
          });
        cursor = r.nextCursor || '';
        if (!cursor) break;
      }
      chats += await syncChats(rpc, get, workspace, key);
    } catch (error) {
      // A full rate window or an outage: what is saved stays, the next run carries on.
      if (!(error instanceof BotdogError)) throw error;
      console.error('Campaign history provider error', error.status);
    }
  }
  return { waiting, updated, replies, chats };
}
