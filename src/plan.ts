import { newStep, type Step } from './model.ts';

/** What the writer proposes for a campaign the user described. Nothing exists until
 * the user approves it. */
export type PlanStep = { type: 'invite' | 'message'; days: number; text: string; reason: string };
export type CampaignPlan = {
  name: string;
  audience: string;
  offer: string;
  ask: string;
  search: SalesSearch;
  /** What the user asked for that the search cannot filter on. */
  notCovered: string[];
  steps: PlanStep[];
};

export type FilterType =
  | 'CURRENT_TITLE'
  | 'SENIORITY_LEVEL'
  | 'FUNCTION'
  | 'REGION'
  | 'INDUSTRY'
  | 'COMPANY_HEADCOUNT'
  | 'RECENTLY_CHANGED_JOBS';
/** Titles have no id: Sales Navigator matches their text. */
export type FilterValue = { id?: string; text: string; excluded?: boolean };
export type SalesSearch = {
  keywords: string;
  filters: { type: FilterType; values: FilterValue[] }[];
};
export const filterLabels: Record<FilterType, string> = {
  CURRENT_TITLE: 'Job title',
  SENIORITY_LEVEL: 'Seniority',
  FUNCTION: 'Function',
  REGION: 'Region',
  INDUSTRY: 'Industry',
  COMPANY_HEADCOUNT: 'Company size',
  RECENTLY_CHANGED_JOBS: 'Recent activity',
};

export const SENIORITIES: Record<string, string> = {
  'Owner / Partner': '320',
  CXO: '310',
  'Vice President': '300',
  Director: '220',
  'Experienced Manager': '210',
  'Entry Level Manager': '200',
  Strategic: '130',
  Senior: '120',
  'Entry Level': '110',
  'In Training': '100',
};
export const FUNCTIONS: Record<string, string> = Object.fromEntries(
  [
    'Accounting',
    'Administrative',
    'Arts and Design',
    'Business Development',
    'Community and Social Services',
    'Consulting',
    'Education',
    'Engineering',
    'Entrepreneurship',
    'Finance',
    'Healthcare Services',
    'Human Resources',
    'Information Technology',
    'Legal',
    'Marketing',
    'Media and Communication',
    'Military and Protective Services',
    'Operations',
    'Product Management',
    'Program and Project Management',
    'Purchasing',
    'Quality Assurance',
    'Real Estate',
    'Research',
    'Sales',
    'Customer Success and Support',
  ].map((name, i) => [name, String(i + 1)]),
);
export const HEADCOUNTS: Record<string, string> = {
  'Self-employed': 'A',
  '1-10': 'B',
  '11-50': 'C',
  '51-200': 'D',
  '201-500': 'E',
  '501-1,000': 'F',
  '1,001-5,000': 'G',
  '5,001-10,000': 'H',
  '10,001+': 'I',
};

/** Names -> the ids LinkedIn knows. A name without an id is reported, never guessed. */
export function searchFrom(
  raw: {
    titles?: string[];
    excludedTitles?: string[];
    seniority?: string[];
    functions?: string[];
    headcount?: string[];
    regions?: string[];
    industries?: string[];
    keywords?: string;
    changedJobs?: boolean;
    notCovered?: string[];
  },
  regions: Record<string, number>,
  industries: Record<string, number>,
): { search: SalesSearch; notCovered: string[] } {
  const notCovered = clean(raw.notCovered);
  const known = (names: string[] | undefined, ids: Record<string, string | number>) => {
    const byName = new Map(Object.entries(ids).map(([n, id]) => [n.toLowerCase(), [n, id]]));
    return clean(names).flatMap((name): FilterValue[] => {
      const found = byName.get(name.toLowerCase());
      if (!found) notCovered.push(name);
      return found ? [{ id: String(found[1]), text: String(found[0]) }] : [];
    });
  };
  const filters: SalesSearch['filters'] = [
    {
      type: 'CURRENT_TITLE',
      values: [
        ...clean(raw.titles)
          .slice(0, 15)
          .map((text) => ({ text })),
        ...clean(raw.excludedTitles)
          .slice(0, 10)
          .map((text) => ({ text, excluded: true })),
      ],
    },
    { type: 'SENIORITY_LEVEL', values: known(raw.seniority, SENIORITIES) },
    { type: 'FUNCTION', values: known(raw.functions, FUNCTIONS) },
    { type: 'REGION', values: known(raw.regions, regions) },
    { type: 'INDUSTRY', values: known(raw.industries, industries) },
    { type: 'COMPANY_HEADCOUNT', values: known(raw.headcount, HEADCOUNTS) },
    {
      type: 'RECENTLY_CHANGED_JOBS',
      values: raw.changedJobs ? [{ id: 'RPC', text: 'Changed jobs' }] : [],
    },
  ];
  return {
    search: {
      keywords: (raw.keywords || '').trim().slice(0, 300),
      filters: filters.filter((f) => f.values.length),
    },
    notCovered: [...new Set(notCovered)],
  };
}
const clean = (names?: string[]) => [
  ...new Set((names || []).map((n) => String(n).trim().slice(0, 100)).filter(Boolean)),
];

/** Leaves one value out, and the whole filter with its last value. */
export function withoutValue(s: SalesSearch, type: FilterType, value: FilterValue): SalesSearch {
  return {
    ...s,
    filters: s.filters
      .map((f) => (f.type === type ? { ...f, values: f.values.filter((v) => v !== value) } : f))
      .filter((f) => f.values.length),
  };
}
/** Exclusions alone would match nearly everyone on LinkedIn. */
export const isEmptySearch = (s: SalesSearch) =>
  !s.keywords && !s.filters.some((f) => f.values.some((v) => !v.excluded));

/** LinkedIn encodes values twice: once inside its own format, once for the address. */
const encodeValue = (text: string) =>
  encodeURIComponent(text).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
/** The search as an address that opens in Sales Navigator with every filter set. */
export function salesNavigatorUrl(s: SalesSearch): string {
  const filters = s.filters.map(
    (f) =>
      `(type:${f.type},values:List(${f.values
        .map(
          (v) =>
            `(${v.id ? `id:${v.id},` : ''}text:${encodeValue(v.text)},selectionType:${v.excluded ? 'EXCLUDED' : 'INCLUDED'})`,
        )
        .join(',')}))`,
  );
  const query = [
    ...(s.keywords ? ['spellCorrectionEnabled:true', `keywords:${encodeValue(s.keywords)}`] : []),
    ...(filters.length ? [`filters:List(${filters.join(',')})`] : []),
  ].join(',');
  return `https://www.linkedin.com/sales/search/people?query=${encodeURIComponent(`(${query})`)}&viewAllFilters=true`;
}

/** The approved texts as an editable sequence. */
export function planSteps(steps: PlanStep[]): Step[] {
  return [
    newStep('visit'),
    ...steps.flatMap((s): Step[] => {
      const step = { ...newStep(s.type), body: s.text.trim() };
      if (s.type === 'invite') return [step, newStep('acceptance')];
      return s.days > 0 ? [{ ...newStep('wait'), hours: s.days * 24 }, step] : [step];
    }),
    newStep('end'),
  ];
}
