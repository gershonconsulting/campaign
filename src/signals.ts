/** What tells the user that a lead is good, and that now is the time. Each user chooses. */
export type Weight = 1 | 3;
export type Choices = Record<string, { weight: Weight; name?: string }>;
export type SignalsInfo = {
  choices: Choices;
  /** Sales Navigator lead lists that can be read. */
  lists: number;
  counts: Record<string, number>;
  checks: Record<string, { at: string | null; reading: boolean; error: string | null }>;
};
export type SignalLead = {
  id: string;
  name: string;
  company: string;
  title: string;
  state: string;
  slug: string;
  campaign: string;
  signals: { id: string; by_hand: boolean }[];
};
export type SignalLeads = { total: number; rows: SignalLead[] };

/** salesnav: campaign-signals reads it from the user's lead lists. radar: Radar already
 * knows it. hand: nothing we can read says so; the user marks the person. */
export type Source = 'salesnav' | 'radar' | 'hand';
type Signal = { id: string; name: string; hint: string; source: Source };
export const signalGroups: { title: string; signals: Signal[] }[] = [
  {
    title: 'Changes in their role',
    signals: [
      { id: 'new_job', name: 'New job', hint: 'Changed jobs recently.', source: 'salesnav' },
      {
        id: 'promoted',
        name: 'Promoted or moved',
        hint: 'Under a year in the position, longer in the company.',
        source: 'salesnav',
      },
    ],
  },
  {
    title: 'Interest in you',
    signals: [
      {
        id: 'viewed_you',
        name: 'Viewed your profile',
        hint: 'Looked at your LinkedIn profile recently.',
        source: 'salesnav',
      },
      {
        id: 'follows_you',
        name: 'Follows your company',
        hint: 'Follows your company page on LinkedIn.',
        source: 'salesnav',
      },
      {
        id: 'reacted',
        name: 'Reacted to your posts',
        hint: 'Liked or commented on something you published.',
        source: 'hand',
      },
    ],
  },
  {
    title: 'Easy to reach',
    signals: [
      {
        id: 'posted',
        name: 'Active on LinkedIn',
        hint: 'Posted recently, so they are likely to read you.',
        source: 'salesnav',
      },
      {
        id: 'shared_connection',
        name: 'Shares a connection',
        hint: 'You both know someone.',
        source: 'radar',
      },
      {
        id: 'past_colleague',
        name: 'Worked with you before',
        hint: 'Was at the same company at the same time.',
        source: 'salesnav',
      },
    ],
  },
  {
    title: 'Company growth',
    signals: [
      {
        id: 'headcount_growth',
        name: 'Team is growing',
        hint: 'More employees than a year ago.',
        source: 'hand',
      },
      { id: 'funding', name: 'Raised funding', hint: 'A recent funding round.', source: 'hand' },
      {
        id: 'new_leader',
        name: 'New senior leader',
        hint: 'Hired or replaced someone at the top.',
        source: 'hand',
      },
    ],
  },
  {
    title: 'Entering a new market',
    signals: [
      {
        id: 'us_hiring',
        name: 'Hiring in the United States',
        hint: 'A company from elsewhere with jobs open in the US.',
        source: 'hand',
      },
      {
        id: 'us_office',
        name: 'Opening a US office',
        hint: 'Announced or just opened.',
        source: 'hand',
      },
      {
        id: 'us_trade_show',
        name: 'Attending a US trade show',
        hint: 'Exhibits, speaks or attends.',
        source: 'hand',
      },
    ],
  },
];
export const signals = signalGroups.flatMap((g) => g.signals);
export const signalName = (id: string, choices: Choices) =>
  signals.find((s) => s.id === id)?.name || choices[id]?.name || id;

export function choose(c: Choices, id: string, weight: Weight | 0): Choices {
  const { [id]: old, ...rest } = c;
  return weight ? { ...rest, [id]: { ...old, weight } } : rest;
}
/** A signal of the user's own. The same name twice is one signal. */
export function addOwn(c: Choices, name: string, id: string): Choices {
  const wanted = name.replace(/\s+/g, ' ').trim().slice(0, 80);
  const known = [...signals.map((s) => s.name), ...Object.values(c).map((x) => x.name || '')];
  if (!wanted || known.some((x) => x.toLowerCase() === wanted.toLowerCase())) return c;
  return { ...c, [`own:${id}`]: { weight: 1, name: wanted } };
}
export function statusLine(
  source: Source,
  check: SignalsInfo['checks'][string] | undefined,
  lists: number,
): string {
  if (source === 'hand') return 'You mark it';
  if (source === 'radar') return 'Known from Radar';
  if (!lists) return 'Needs a Sales Navigator lead list';
  if (check?.error) return check.error;
  if (!check || (check.reading && !check.at)) return 'First check under way';
  return `Checked ${new Date(check.at!).toLocaleDateString()}`;
}
