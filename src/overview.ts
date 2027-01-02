/** Numbers behind the Growth and Personas pages, which follow Radar's pages of the same name. */
import { roleOf } from './personas.ts';
import { newYorkDay, rate, type Daily } from './results.ts';

export type Metric = 'i' | 'a' | 'm' | 'r';
export type Grain = 'day' | 'week' | 'month';
export type Point = { key: string; label: string; count: number; total: number };

const at = (s: string) => new Date(`${s}T12:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
function keyOf(day: string, grain: Grain) {
  if (grain === 'day') return day;
  if (grain === 'month') return `${day.slice(0, 7)}-01`;
  const d = at(day);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return iso(d);
}
/** Every period from the first activity of any kind until today, quiet ones included. */
export function growth(daily: Daily[], metric: Metric, grain: Grain, now = new Date()): Point[] {
  if (!daily.length) return [];
  const today = newYorkDay(now),
    first = daily.reduce((s, x) => (x.d < s ? x.d : s), today),
    counts = new Map<string, number>();
  for (const x of daily) {
    const key = keyOf(x.d, grain);
    counts.set(key, (counts.get(key) || 0) + x[metric]);
  }
  const out: Point[] = [];
  let total = 0;
  for (const d = at(keyOf(first, grain)); iso(d) <= today;) {
    const key = iso(d),
      count = counts.get(key) || 0;
    total += count;
    const label = d.toLocaleDateString('en-US', {
      timeZone: 'UTC',
      month: 'short',
      ...(grain === 'month' ? { year: '2-digit' as const } : { day: 'numeric' as const }),
    });
    out.push({ key, label: grain === 'week' ? `Week of ${label}` : label, count, total });
    if (grain === 'month') d.setUTCMonth(d.getUTCMonth() + 1);
    else d.setUTCDate(d.getUTCDate() + (grain === 'week' ? 7 : 1));
  }
  return out;
}
export function growthFigures(points: Point[]) {
  const counts = points.map((p) => p.count),
    current = counts.at(-1) || 0,
    before = counts.at(-2) || 0,
    active = counts.filter(Boolean),
    best = points.reduce<Point | null>((b, p) => (p.count > (b?.count || 0) ? p : b), null),
    total = points.at(-1)?.total || 0;
  return {
    total,
    current,
    before,
    /** Null when there is nothing to compare with. */
    change: before ? Math.round(((current - before) / before) * 100) : null,
    best,
    average: active.length ? Math.round((total / active.length) * 10) / 10 : 0,
  };
}

/** One campaign and job title: people, reached, invited, accepted, messages, replied, an example. */
export type TitleRow = {
  c: string;
  t: string;
  n: number;
  reached: number;
  i: number;
  a: number;
  m: number;
  r: number;
  ex: { name: string; company: string | null; slug: string } | null;
};
export type Share = { label: string; pct: number };
export type CampaignPersona = {
  name: string;
  people: number;
  share: number;
  founders: number;
  reached: number;
  invited: number;
  accepted: number;
  messages: number;
  replied: number;
  verdict: 'waiting' | 'early' | 'replies' | 'silent';
  titles: Share[];
  campaigns: Share[];
  examples: { name: string; title: string; company: string | null; slug: string }[];
};
/** Below this many messages a success rate says nothing yet. */
const ENOUGH = 20;
const MIN_PEOPLE = 3;
/** Buttons and notes of the LinkedIn page that were read as a job title. */
const notATitle = /^(show more|save lead|\d+ recent posts? on linkedin)$/i;

export function campaignPersonas(rows: TitleRow[], names: Map<string, string>) {
  const total = rows.reduce((s, r) => s + r.n, 0),
    groups = new Map<string, TitleRow[]>();
  let untitled = 0;
  for (const r of rows) {
    const role = notATitle.test(r.t) ? '' : roleOf(r.t);
    if (role) groups.set(role, [...(groups.get(role) || []), r]);
    else untitled += r.n;
  }
  const add = (list: TitleRow[], k: 'n' | 'reached' | 'i' | 'a' | 'm' | 'r') =>
    list.reduce((s, r) => s + r[k], 0);
  const top = (list: TitleRow[], label: (r: TitleRow) => string, people: number): Share[] => {
    const m = new Map<string, { label: string; n: number }>();
    for (const r of [...list].sort((a, b) => b.n - a.n)) {
      const text = label(r),
        x = m.get(text.toLowerCase()) || { label: text, n: 0 };
      x.n += r.n;
      m.set(text.toLowerCase(), x);
    }
    return [...m.values()]
      .sort((a, b) => b.n - a.n)
      .slice(0, 4)
      .map((x) => ({ label: x.label, pct: Math.round((x.n * 100) / people) }));
  };
  const personas = [...groups]
    .map(([name, list]): CampaignPersona => {
      const people = add(list, 'n'),
        messages = add(list, 'm'),
        replied = add(list, 'r');
      return {
        name,
        people,
        share: Math.round((people * 100) / total),
        founders: Math.round(
          (add(
            list.filter((r) => /found(er|ing)\b/i.test(r.t)),
            'n',
          ) *
            100) /
            people,
        ),
        reached: add(list, 'reached'),
        invited: add(list, 'i'),
        accepted: add(list, 'a'),
        messages,
        replied,
        verdict: !add(list, 'reached')
          ? 'waiting'
          : messages < ENOUGH
            ? 'early'
            : replied
              ? 'replies'
              : 'silent',
        titles: top(list, (r) => r.t, people),
        campaigns: top(list, (r) => names.get(r.c) || 'Other campaign', people),
        examples: [...list]
          .sort((a, b) => b.r - a.r || b.reached - a.reached || b.n - a.n)
          .filter((r) => r.ex?.name)
          .slice(0, 5)
          .map((r) => ({ ...r.ex!, title: r.t })),
      };
    })
    .filter((p) => p.people >= MIN_PEOPLE)
    // "Other" says the least, so it closes the list.
    .sort((a, b) => Number(a.name === 'Other') - Number(b.name === 'Other') || b.people - a.people);
  // The best persona needs enough messages to mean something.
  const best =
    personas
      .filter((p) => p.replied && p.messages >= ENOUGH)
      .sort((a, b) => b.replied / b.messages - a.replied / a.messages)[0] || null;
  return {
    total,
    untitled,
    personas,
    grouped: personas.reduce((s, p) => s + p.people, 0),
    reached: add(rows, 'reached'),
    replied: add(rows, 'r'),
    success: rate(add(rows, 'r'), add(rows, 'm')),
    best,
  };
}
