/** Results of every campaign, whichever tool ran it. Shapes match
 * campaign_results(), campaign_followups() and campaign_people(). */
export type ResultCampaign = {
  id: string;
  /** 'botdog' is only the stored name for the earlier campaigns, sent with another tool. */
  source: 'campaign' | 'botdog';
  name: string;
  status: 'draft' | 'running' | 'paused' | 'completed' | 'archived';
  app_campaign_id: string | null;
  started_at: string | null;
  sender: string | null;
  contacts: number;
  in_progress: number;
  failed: number;
  skipped: number;
  visits: number;
  invites: number;
  accepted: number;
  messages: number;
  replies: number;
  last_at: string | null;
  synced_at: string | null;
  todo: number;
  /** Kept, but off the screens. Missing until the database reports it. */
  hidden?: boolean;
};
export type Daily = { c: string; d: string; i: number; a: number; m: number; r: number };
/** People in common, per campaign and day of the invitation: invitations with a number (k), the
 * sum (s), and how many share at least one person (w). */
export type SharedDay = { c: string; d: string; k: number; s: number; w: number };
export type Results = {
  generated_at: string;
  campaigns: ResultCampaign[];
  daily: Daily[];
  /** Missing until the database reports it. */
  shared?: SharedDay[];
};
/** What the dashboard and the campaign list show: hidden campaigns and their numbers are left out.
 * Follow-ups are a separate list and keep everyone who replied. */
export function visible(r: Results): Results {
  const campaigns = r.campaigns.filter((c) => !(c.hidden ?? c.source === 'botdog'));
  const ids = new Set(campaigns.map((c) => c.id));
  return {
    ...r,
    campaigns,
    daily: r.daily.filter((d) => ids.has(d.c)),
    ...(r.shared && { shared: r.shared.filter((d) => ids.has(d.c)) }),
  };
}
export type FollowUp = {
  id: string;
  source: 'campaign' | 'botdog';
  name: string;
  company: string;
  title: string;
  slug: string;
  thread: string | null;
  campaign_id: string;
  campaign: string;
  at: string;
  done: boolean;
  // Missing until the ratings are installed in the database.
  fit?: Level | null;
  interest?: Level | null;
  reason?: string | null;
  fit_from?: 'radar' | 'title' | 'no_target' | null;
  fit_by_hand?: boolean;
  interest_by_hand?: boolean;
  can_rate?: boolean;
};
export const LEVELS = ['High', 'Medium', 'Low'] as const;
export type Level = (typeof LEVELS)[number];
export const REASON_LABEL: Record<string, string> = {
  interested: 'Shows interest or asks for something',
  replied: 'Answered, without a clear yes or no',
  declined: 'Said no',
  later: 'Not now, maybe later',
  away: 'Away or out of office',
  selling: 'Selling something to you',
  greeting: 'Greeting only',
  unreadable: 'The conversation could not be read',
};
export const FIT_LABEL: Record<string, string> = {
  radar: "Profile compared with Gershon's ICP in Radar",
  title: "Job title compared with Gershon's ICP in Radar",
  no_target: 'This campaign has no target customer to compare with yet',
};
/** '' matches everyone, 'none' the people without a rating. */
export const hasLevel = (value: Level | null | undefined, wanted: string) =>
  !wanted || (wanted === 'none' ? !value : value === wanted);
export type PersonRow = {
  id: string;
  name: string;
  company: string;
  title: string;
  state: string;
  slug: string;
  thread: string | null;
  invite_sent_at: string | null;
  connected_at: string | null;
  last_message_at: string | null;
  last_error: string | null;
  /** People in common with the sender; null when LinkedIn did not say. */
  shared_connections?: number | null;
  /** Missing until the database reports it. */
  status?: Reach;
};
/** Nothing went out, an invitation or a message did, or the person replied. */
export type Reach = 'nothing' | 'sent' | 'replied';
export const REACH: [Reach, string][] = [
  ['nothing', 'Nothing'],
  ['sent', 'Sent'],
  ['replied', 'Replied'],
];
/** Why a person was stopped, in plain words; anything else is shown as recorded. */
export const ERROR_LABEL: Record<string, string> = {
  'Connection required; sequence has no invitation':
    'Not connected with you on LinkedIn, and this campaign sends no invitation',
  'Provider action failed': 'LinkedIn refused the request',
};
export type People = {
  total: number;
  /** The whole campaign, whatever is searched or filtered. Missing until the database reports it. */
  counts?: Record<Reach, number>;
  steps: { type: string; delay_days: number; text: string }[];
  rows: PersonRow[];
};

/** A reply is "to follow up" for 30 days; after that it is an older reply. */
export const FOLLOW_UP_DAYS = 30;
export function followUpStatus(p: FollowUp, now = new Date()): 'todo' | 'older' | 'done' {
  if (p.done) return 'done';
  return +now - Date.parse(p.at) <= FOLLOW_UP_DAYS * 86400000 ? 'todo' : 'older';
}

export const profileUrl = (slug: string) =>
  `https://www.linkedin.com/in/${encodeURIComponent(slug)}/`;
/** The exact conversation: on LinkedIn when its thread is known, else the profile. LinkedIn's /messaging/compose/?recipient= opens an empty page when there is no
 * conversation yet, so it is never used. The label says where the link really goes. */
export function conversationLink(p: { thread: string | null; slug: string }) {
  const id = /^CLASSIC_(2-[A-Za-z0-9+/_=-]+)$/.exec(p.thread || '')?.[1];
  if (id)
    return { label: 'Open conversation', url: `https://www.linkedin.com/messaging/thread/${id}/` };
  return { label: 'Open profile', url: profileUrl(p.slug) };
}

/** "44.8%", or "–" when there is nothing to divide by. */
export const rate = (part: number, whole: number) =>
  whole ? `${Math.round((part / whole) * 1000) / 10}%` : '–';

export type Totals = { i: number; a: number; m: number; r: number };
const iso = (d: Date) => d.toLocaleDateString('en-CA');
export const daysAgo = (days: number, now = new Date()) => {
  const d = new Date(now);
  d.setDate(d.getDate() - days + 1);
  return iso(d);
};
/** Totals between two dates (inclusive), optionally for one campaign. */
export function sum(daily: Daily[], from = '', to = '9999', campaign = ''): Totals {
  const t = { i: 0, a: 0, m: 0, r: 0 };
  for (const x of daily)
    if (x.d >= from && x.d <= to && (!campaign || x.c === campaign))
      ((t.i += x.i), (t.a += x.a), (t.m += x.m), (t.r += x.r));
  return t;
}

/** People in common between two dates (inclusive), optionally for one campaign. Only invitations
 * whose number is known count, so an unknown one never lowers the average. */
export function inCommon(shared: SharedDay[] = [], from = '', to = '9999', campaign = '') {
  const t = { k: 0, s: 0, w: 0 };
  for (const x of shared)
    if (x.d >= from && x.d <= to && (!campaign || x.c === campaign))
      ((t.k += x.k), (t.s += x.s), (t.w += x.w));
  return {
    known: t.k,
    average: t.k ? (t.s / t.k).toFixed(1) : '–',
    withAny: rate(t.w, t.k),
  };
}

export type Bucket = Totals & { key: string; label: string };
/** One bar group per day up to a month, per week up to six months, then per month. */
export function buckets(daily: Daily[], from: string, to: string, campaign = ''): Bucket[] {
  const at = (s: string) => new Date(`${s}T12:00:00`);
  const span = Math.round((+at(to) - +at(from)) / 86400000) + 1;
  const unit = span <= 31 ? 'day' : span <= 185 ? 'week' : 'month';
  const keyOf = (s: string) => {
    if (unit === 'day') return s;
    if (unit === 'month') return `${s.slice(0, 7)}-01`;
    const d = at(s);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return iso(d);
  };
  const out = new Map<string, Bucket>();
  for (const d = at(from); iso(d) <= to; d.setDate(d.getDate() + 1)) {
    const key = keyOf(iso(d));
    if (!out.has(key))
      out.set(key, {
        key,
        label: at(key).toLocaleDateString(
          'en-US',
          unit === 'month'
            ? { month: 'short', year: '2-digit' }
            : { month: 'short', day: 'numeric' },
        ),
        i: 0,
        a: 0,
        m: 0,
        r: 0,
      });
  }
  for (const x of daily) {
    if (x.d < from || x.d > to || (campaign && x.c !== campaign)) continue;
    const b = out.get(keyOf(x.d))!;
    ((b.i += x.i), (b.a += x.a), (b.m += x.m), (b.r += x.r));
  }
  return [...out.values()];
}

export type Report = 'week' | 'month';
export type Period = { from: string; to: string; prevFrom: string; prevTo: string; open: boolean };
/** The day in New York, which is how the daily numbers are counted. */
export const newYorkDay = (at: string | Date) =>
  new Date(at).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
/** A week (Monday to Sunday) or a month, `back` periods before the current one, and the period to
 * compare it with. The current period stops at yesterday and is compared with the same days of the
 * one before. Null when it has no full day yet. */
export function reportPeriod(kind: Report, back: number, now = new Date()): Period | null {
  const today = newYorkDay(now);
  const add = (s: string, days: number) => {
    const d = new Date(`${s}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const start = (b: number) => {
    const d = new Date(`${today}T12:00:00Z`);
    if (kind === 'week') return add(today, -((d.getUTCDay() + 6) % 7) - 7 * b);
    d.setUTCMonth(d.getUTCMonth() - b, 1);
    return d.toISOString().slice(0, 10);
  };
  const from = start(back),
    prevFrom = start(back + 1),
    prevEnd = add(from, -1);
  if (back > 0)
    return { from, to: add(start(back - 1), -1), prevFrom, prevTo: prevEnd, open: false };
  const to = add(today, -1);
  if (to < from) return null;
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
  const same = add(prevFrom, days);
  return { from, to, prevFrom, prevTo: same < prevEnd ? same : prevEnd, open: true };
}

/** One plain sentence: how this campaign compares with all campaigns together. */
export function verdict(c: ResultCampaign, all: ResultCampaign[]): string {
  if (!c.invites && !c.messages) return 'Nothing has been sent in this campaign yet.';
  const t = all.reduce(
    (s, x) => ({
      i: s.i + x.invites,
      a: s.a + x.accepted,
      m: s.m + x.messages,
      r: s.r + x.replies,
    }),
    { i: 0, a: 0, m: 0, r: 0 },
  );
  const parts: string[] = [];
  if (c.invites)
    parts.push(
      `${rate(c.accepted, c.invites)} of invitations accepted (your average is ${rate(t.a, t.i)})`,
    );
  if (c.messages)
    parts.push(
      `${rate(c.replies, c.messages)} replies per message (your average is ${rate(t.r, t.m)})`,
    );
  const small = Math.max(c.invites, c.messages) < 20 ? ' Too few sends to judge yet.' : '';
  return `${parts.join(', ')}.${small}`;
}

/** The status to show: a running campaign whose start date is still ahead is only scheduled. */
export const shownStatus = (c: Pick<ResultCampaign, 'status' | 'started_at'>, now = new Date()) =>
  c.status === 'running' && c.started_at && Date.parse(c.started_at) > +now
    ? 'scheduled'
    : c.status;
/** The campaigns running now, how many start later, and their success since they started.
 * Success = replies per message sent, the same reply rate as everywhere else. */
export function runningNow(campaigns: ResultCampaign[], now = new Date()) {
  const list = campaigns.filter((c) => shownStatus(c, now) === 'running');
  const messages = list.reduce((s, c) => s + c.messages, 0),
    replies = list.reduce((s, c) => s + c.replies, 0);
  return {
    list,
    scheduled: campaigns.filter((c) => shownStatus(c, now) === 'scheduled').length,
    messages,
    replies,
    success: rate(replies, messages),
  };
}

export const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  running: 'Running',
  paused: 'Paused',
  completed: 'Completed',
  archived: 'Archived',
};
export const STATE_LABEL: Record<string, string> = {
  queued: 'Waiting',
  looked_up: 'Ready to contact',
  invite_sent: 'Invited',
  connected: 'Connected',
  messaging: 'In conversation sequence',
  finished: 'Sequence finished, no reply',
  replied: 'Replied',
  failed: 'Failed',
  invite_expired: 'Invitation not accepted',
};
