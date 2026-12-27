import { type Icp, icpOutline } from './knowledge.ts';

/** Ideal customers suggested from the people Sales Navigator recommends to the user.
 * The groups follow Radar's Personas page (functions/api/personas.js): role and industry,
 * at least three people each. Change the rules there and here together. */
export type PersonaLead = { title: string; industry: string; size: string; geo: string };
export type Persona = Omit<Icp, 'id'> & { people: number; share: number; summary: string };

const minPeople = 3;
const maxPersonas = 7;

const roles: [string, RegExp][] = [
  [
    'Investor / Board',
    /\b(investor|venture|general partner|managing partner|board member|chair(man|woman)?|angel)\b/i,
  ],
  [
    'CTO / Technical lead',
    /\b(cto|cpto|chief (technology|technical|product( and technology)?) officer|vp (of )?engineering|head of engineering|engineering|technical co-?founder)\b/i,
  ],
  ['COO / Operations', /\b(coo|chief operating officer|operations|ops)\b/i],
  ['CFO / Finance', /\b(cfo|chief financial officer|finance|financial)\b/i],
  ['CMO / Marketing', /\b(cmo|chief marketing officer|marketing|brand|growth)\b/i],
  [
    'Sales / Revenue',
    /\b(cro|chief revenue officer|sales|revenue|business development|partnerships?)\b/i,
  ],
  ['Product', /\b(cpo|chief product officer|product)\b/i],
  ['HR / People', /\b(chro|people|talent|human resources|hr)\b/i],
  [
    'CEO / President',
    /\b(ceo|chief executive|president|managing director|general manager|owner|directeur g[ée]n[ée]ral)\b/i,
  ],
  ['Founder', /\bfound(er|ing)\b/i],
];
export function roleOf(title: string): string {
  if (!title.trim()) return '';
  // A founder who is also CEO is a CEO; a "Co-founder & CTO" is technical.
  if (/\b(ceo|chief executive)\b/i.test(title) && !/\b(cto|chief technology)\b/i.test(title))
    return 'CEO / President';
  const role = roles.find(([, re]) => re.test(title));
  if (role) return role[0];
  return /\b(vp|vice president|head|director|chief)\b/i.test(title) ? 'Other executive' : 'Other';
}
const isFounder = (title: string) => /found(er|ing)\b/i.test(title);

const industries: [string, RegExp][] = [
  [
    'Health & Life sciences',
    /health|hospital|medical|pharma|biotech|life science|wellness|fitness|mental|clinic|veterinar|diagnos/i,
  ],
  [
    'Software & AI',
    /software|internet|information technology|it services|computer|data|artificial|technology, information|saas|cyber|network/i,
  ],
  [
    'Financial services',
    /financ|bank|insurance|invest|capital|venture|accounting|fintech|payment|real estate/i,
  ],
  [
    'Marketing & Media',
    /marketing|advertis|media|publishing|public relations|design|entertainment|broadcast/i,
  ],
  [
    'Industry & Manufacturing',
    /manufactur|industrial|machinery|automotive|aviation|aerospace|chemical|construction|building|electrical|semiconductor|robot|energy|oil|utilities|mining|plastics/i,
  ],
  [
    'Consulting & Services',
    /consult|legal|law|staffing|recruit|outsourc|professional services|business services|human resources/i,
  ],
  [
    'Retail & Consumer',
    /retail|consumer|food|beverage|apparel|fashion|cosmetic|luxury|e-?commerce|restaurant|hospitality|travel/i,
  ],
  ['Education & Research', /education|e-learning|research|university|academ|think tank/i],
];
export const industryOf = (industry: string) =>
  !industry.trim() ? '' : industries.find(([, re]) => re.test(industry))?.[0] || 'Other industries';

const countries: [string, RegExp][] = [
  [
    'United States',
    /united states|new york|brooklyn|manhattan|jersey|connecticut|bay area|california|los angeles|seattle|boston|massachusetts|texas|dallas|houston|austin|florida|miami|chicago|illinois|atlanta|georgia|denver|colorado|philadelphia|washington/i,
  ],
  ['France', /france|paris|lyon|marseille/i],
  ['United Kingdom', /united kingdom|london|england|scotland/i],
  ['Canada', /canada|toronto|montr[ée]al|vancouver/i],
];
/** A country, or nothing: a metropolitan area we cannot place is never guessed. */
export function countryOf(geo: string): string {
  const known = countries.find(([, re]) => re.test(geo));
  if (known) return known[0];
  const last = geo.split(',').pop()!.trim();
  return /\b(area|region|metropolitan|greater)\b/i.test(last) ? '' : last;
}
export function sizeOf(size: string): string {
  const n = Number(size.replace(/,/g, '').match(/^\d+/)?.[0]);
  if (!n) return '';
  return n < 11 ? '1-10' : n < 51 ? '11-50' : n < 201 ? '51-200' : n < 1001 ? '201-1000' : '1000+';
}

/** The most frequent known values, each covering at least a tenth of the group. */
function top(values: string[], limit: number): string[] {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) || 0) + 1);
  return [...counts]
    .filter(([, n]) => n >= values.length / 10)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([v]) => v);
}

function describe(role: string, group: string, people: PersonaLead[], total: number): Persona {
  const sizes = top(
    people.map((p) => sizeOf(p.size)),
    3,
  ).sort((a, b) => parseInt(a) - parseInt(b));
  const places = top(
    people.map((p) => countryOf(p.geo)),
    3,
  );
  const founders = people.filter((p) => isFounder(p.title)).length;
  const company = [
    top(
      people.map((p) => p.industry.trim()),
      3,
    ).join(', '),
    sizes.length ? `${sizes.join(', ')} employees` : '',
    places.join(', '),
  ].filter(Boolean);
  const mostlyFounders = role !== 'Founder' && founders * 2 >= people.length;
  const who = mostlyFounders ? `${role}, usually also a founder` : role;
  const [first, second, ...rest] = icpOutline.split('\n');
  return {
    name: `${role} · ${group}`,
    description: [`${first} ${company.join('; ')}`, `${second} ${who}`, ...rest].join('\n'),
    summary: [mostlyFounders ? 'Usually also founders' : '', ...company.slice(1)]
      .filter(Boolean)
      .join(' · '),
    people: people.length,
    share: Math.round((people.length * 100) / total),
  };
}

export function suggestPersonas(leads: PersonaLead[]): Persona[] {
  const groups = new Map<string, PersonaLead[]>();
  const add = (key: string, people: PersonaLead[]) =>
    groups.set(key, [...(groups.get(key) || []), ...people]);
  for (const lead of leads) {
    const role = roleOf(lead.title);
    // "Other" people share nothing one could write to.
    if (role && role !== 'Other')
      add(`${role}|${industryOf(lead.industry) || 'Mixed industries'}`, [lead]);
  }
  const bySize = (a: [string, PersonaLead[]], b: [string, PersonaLead[]]) =>
    b[1].length - a[1].length;
  const main = [...groups]
    .filter(([key, p]) => p.length >= minPeople && !key.endsWith('|Mixed industries'))
    .sort(bySize)
    .slice(0, maxPersonas);
  // Small groups with the same role become one group across industries.
  const rest = [...groups].filter(([key]) => !main.some(([m]) => m === key));
  groups.clear();
  for (const [key, people] of rest) add(`${key.split('|')[0]}|Mixed industries`, people);
  const mixed = [...groups]
    .filter(([, p]) => p.length >= minPeople)
    .sort(bySize)
    .slice(0, maxPersonas - main.length);
  return [...main, ...mixed].map(([key, people]) => {
    const [role, group] = key.split('|');
    return describe(role, group, people, leads.length);
  });
}
