/** What onboarding reads on the user's own LinkedIn account. Nothing is sent or saved there. */
import type { PersonaLead } from '../../../src/personas.ts';
import { salesNavigatorSource } from './prospect-lists.ts';

type Row = Record<string, any>;
type Call = <T>(account: string, path: string, init?: RequestInit) => Promise<T>;
export type LeadList = { id: string; name: string; count: number };
/** Every saved lead, one lead list, or the address of a search or a list. */
export type LeadSource = { list?: string; url?: string };
export class SourceError extends Error {}

/** Only what describes a kind of customer: no name, company, profile or LinkedIn id. */
export function leadOf(row: Row): PersonaLead {
  const jobs: Row[] = Array.isArray(row.work_experience) ? row.work_experience : [];
  const job = jobs.find((j) => !j.ended_on) || jobs[0] || {};
  const company: Row = job.company || {};
  const from = company.headcount_range?.from;
  return {
    title: String(job.job_title || row.specifics?.headline || row.headline || '').slice(0, 200),
    industry: String(company.industries?.[0] || row.industry || '').slice(0, 100),
    size: Number.isFinite(from) ? String(from) : '',
    geo: String(row.location || job.location || '').slice(0, 100),
  };
}

const PAGE = 100;
export async function readLeadLists(call: Call, account: string): Promise<LeadList[]> {
  const r = await call<{ data?: Row[] }>(
    account,
    `linkedin/sales-navigator/lead-lists?limit=${PAGE}`,
  );
  if (!Array.isArray(r.data)) throw new Error('Unexpected answer');
  return r.data
    .filter((l) => l.id && l.items_count > 0)
    .map((l) => ({ id: String(l.id), name: String(l.name || 'List'), count: l.items_count }));
}
/** At most two pages: 200 people are enough to see who they are, and LinkedIn counts the calls. */
export async function readLeads(
  call: Call,
  account: string,
  source: LeadSource,
): Promise<{ leads: PersonaLead[]; total: number }> {
  let path = 'linkedin/sales-navigator/search/people',
    body: unknown = { saved_resources: { saved_leads: true } };
  if (source.url) {
    try {
      ({ path, body } = salesNavigatorSource(source.url));
    } catch (e) {
      throw new SourceError((e as Error).message);
    }
  } else if (source.list) {
    if (!/^[\w-]{1,80}$/.test(source.list)) throw new SourceError('Choose one of your lists.');
    path = `linkedin/sales-navigator/lead-lists/${source.list}`;
    body = {};
  }
  const leads: PersonaLead[] = [];
  let total = 0;
  for (let offset = 0; offset < 2 * PAGE;) {
    const r = await call<{ data?: Row[]; total_count?: number }>(
      account,
      `${path}?offset=${offset}&limit=${PAGE}`,
      { method: 'POST', body: JSON.stringify(body) },
    );
    if (!Array.isArray(r.data)) throw new Error('Unexpected answer');
    leads.push(...r.data.map(leadOf));
    offset += r.data.length;
    total = Math.max(r.total_count || 0, offset);
    if (!r.data.length || offset >= (r.total_count ?? offset)) break;
  }
  return { leads, total };
}

/** The user's own profile as text for the writer, and whose account was connected. */
export async function readOwnProfile(call: Call, account: string) {
  const me = await call<Row>(account, 'users/me?variant=linkedin_classic');
  const name =
    [me.first_name, me.last_name].filter(Boolean).join(' ') || String(me.display_name || '');
  const headline = String(me.headline || me.specifics?.headline || '');
  const about = String(me.description || me.summary || me.specifics?.summary || '');
  return {
    slug: String(me.public_identifier || ''),
    name,
    body: [name && `Name: ${name}`, headline && `Headline: ${headline}`, about && `About: ${about}`]
      .filter(Boolean)
      .join('\n')
      .slice(0, 8000),
  };
}
