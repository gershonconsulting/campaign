import type { Data } from './model.ts';
/** Real campaigns and senders as the sending engine holds them. Read-only:
 * the browser never writes these facts. Shapes match campaign_engine_live(). */
export type LiveSender = {
  id: string;
  label: string;
  timezone: string;
  working_days: number[];
  hours_start: string;
  hours_end: string;
  invite_limit: number;
  message_limit: number;
  status: 'active' | 'paused' | 'disconnected';
  paused_reason: string | null;
  mode: string;
  invites_today: number;
  messages_today: number;
};
export type LiveCampaign = {
  id: string;
  name: string;
  status: 'draft' | 'running' | 'paused' | 'completed';
  started_at: string | null;
  sender: string | null;
  contacts: number;
  finished: number;
  failed: number;
  replied: number;
  invites_sent: number;
  messages_sent: number;
  refused: number;
  pending: number;
  next_at: string | null;
  last_error: string | null;
};
export type EngineLive = {
  generated_at: string;
  engine: { sending_enabled: boolean; pilot_mode: boolean } | null;
  senders: LiveSender[];
  campaigns: LiveCampaign[];
};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** "Mon–Fri" for a run of consecutive days, otherwise "Mon, Wed, Fri". */
export function workingDays(days: number[]): string {
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (!d.length) return 'No working days';
  const run = d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  return run && d.length > 2
    ? `${DAYS[d[0]]}–${DAYS[d[d.length - 1]]}`
    : d.map((x) => DAYS[x]).join(', ');
}

export const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Contacts the campaign is done with, whatever the outcome. */
export const settled = (c: LiveCampaign) => Math.min(c.contacts, c.finished + c.failed + c.replied);

export const percent = (c: LiveCampaign) =>
  c.contacts ? Math.round((settled(c) / c.contacts) * 100) : 0;

/** One plain line under the campaign name: what is waiting or what went wrong. */
export function campaignNote(c: LiveCampaign): string {
  const parts: string[] = [];
  if (c.sender) parts.push(c.sender);
  if (c.pending) parts.push(`${c.pending} waiting to send`);
  if (c.refused) parts.push(`${c.refused} refused by LinkedIn`);
  if (c.failed) parts.push(`${c.failed} failed`);
  if (c.last_error && (c.pending || c.failed)) parts.push(c.last_error);
  return parts.join(' · ');
}

/** What the LinkedIn accounts screen offers: nothing once an account is connected. */
export type ConnectStep = 'connect' | 'reconnect' | 'connected';
export const sessionLost = (s: Pick<LiveSender, 'status' | 'paused_reason'>) =>
  s.status === 'disconnected' || /^account\.status\./.test(s.paused_reason || '');
export function connectStep(senders: Pick<LiveSender, 'status' | 'paused_reason'>[]): ConnectStep {
  if (!senders.length) return 'connect';
  return senders.some(sessionLost) ? 'reconnect' : 'connected';
}

/** The state of the sending switch in words. */
export function engineLine(e: EngineLive, stopped = false): string {
  if (stopped) return 'Sending is OFF · stopped in Settings';
  if (!e.engine) return 'Sending engine not installed';
  const mode = e.engine.pilot_mode ? ' · pilot mode (approved contacts only)' : '';
  return `Sending is ${e.engine.sending_enabled ? 'ON' : 'OFF'}${mode}`;
}

export function totals(e: EngineLive) {
  return e.campaigns.reduce(
    (t, c) => ({
      messages: t.messages + c.messages_sent,
      invites: t.invites + c.invites_sent,
      contacts: t.contacts + c.contacts,
    }),
    { messages: 0, invites: 0, contacts: 0 },
  );
}

/** What was really sent and received, from campaign_engine_activity(). */
export type EngineActivity = {
  campaigns: {
    id: string;
    in_app: boolean;
    name: string;
    status: string;
    started_at: string | null;
    contacts: number;
    open: number;
  }[];
  activity: { id: string; campaign: string; type: string; at: string; name: string }[];
};
const DETAIL: Record<string, string> = {
  'invitation.sent': 'Invitation sent',
  'invitation.accepted': 'Invitation accepted',
  'message.sent': 'Message sent',
  'reply.received': 'Replied',
};
/** The workspace as the reporting screens read it: engine facts replace the
 * draft's empty history, and campaigns started outside the app are listed too. */
export function withEngine(data: Data, e: EngineActivity): Data {
  const known = new Set(data.campaigns.map((c) => c.id));
  const client = data.clients[0]?.id || '';
  return {
    ...data,
    campaigns: [
      ...data.campaigns,
      ...e.campaigns
        .filter((c) => !known.has(c.id))
        .map(
          (c) =>
            ({
              id: c.id,
              name: c.name,
              clientId: client,
              status: c.status,
              startedAt: c.started_at || undefined,
              steps: [],
            }) as unknown as Data['campaigns'][number],
        ),
    ],
    people: [
      ...data.people,
      ...e.activity.map(
        (a) =>
          ({ id: `engine-${a.id}`, firstName: a.name, lastName: '' }) as Data['people'][number],
      ),
    ],
    activities: e.activity.map((a) => ({
      id: a.id,
      campaignId: a.campaign,
      personId: `engine-${a.id}`,
      type: a.type,
      at: a.at,
      detail: DETAIL[a.type] || a.type,
    })),
  };
}
