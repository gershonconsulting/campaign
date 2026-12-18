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

/** The state of the sending switch in words. */
export function engineLine(e: EngineLive): string {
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
