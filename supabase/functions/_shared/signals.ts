import { call, UnipileError } from './unipile-v2.ts';

type Rpc = (name: string, args?: Record<string, unknown>) => Promise<any>;
type Next = { token: string; account: string; signal: string; list: string; offset: number };
const PAGE = 100;
/** Sales Navigator shows no more than this for one search. */
const MOST = 2500;

/** One Sales Navigator people-search filter per signal (Unipile: Perform People Search). */
export const FILTERS: Record<string, Record<string, unknown>> = {
  viewed_you: { viewed_your_profile_recently: true },
  follows_you: { following_your_company: true },
  new_job: { changed_jobs: true },
  // Less than a year in the position, more than a year in the company.
  // Unipile takes only 1, 3, 6 or 10 as min, and 1, 2, 5 or 10 as max.
  promoted: {
    years_in_position: [{ max: 1 }],
    years_in_company: [{ min: 1, max: 2 }, { min: 3, max: 5 }, { min: 6, max: 10 }, { min: 10 }],
  },
  past_colleague: { past_colleague: true },
  posted: { posted_on_linkedin: true },
};

/** The part of a LinkedIn id that names the member; same rule as campaign_engine.member_key. */
export function memberKey(row: Record<string, unknown>): string {
  for (const value of [row.id, row.provider_id, row.profile_url]) {
    const m = String(value || '').match(/(?:^|[/:(,])AC[a-zA-Z0-9]A([A-Za-z0-9_-]{8})/);
    if (m) return m[1];
  }
  return '';
}

/** Reads one page: who on the list shows the signal. Names and profiles are not kept. */
export async function checkNext(rpc: Rpc, search: typeof call = call) {
  const next: Next | null = await rpc('campaign_signal_next');
  if (!next) return { checked: '' };
  const fail = (p_error: string, p_seconds: number) =>
    rpc('campaign_signal_failed', { p_token: next.token, p_error, p_seconds });
  const day = 86400;
  try {
    const page = await search<{ data?: Record<string, unknown>[]; total_count?: number }>(
      next.account,
      `linkedin/sales-navigator/search/people?offset=${next.offset}&limit=${PAGE}`,
      {
        method: 'POST',
        body: JSON.stringify({ lead_list: { include: [next.list] }, ...FILTERS[next.signal] }),
      },
    );
    if (!Array.isArray(page.data)) throw new Error('Unexpected answer');
    const people = page.data.map(memberKey).filter(Boolean);
    // Ids we cannot read, or a search wider than any lead list: never mark anyone from it.
    if ((page.data.length && !people.length) || (page.total_count || 0) > 10000)
      throw new Error('Unexpected answer');
    const offset = next.offset + page.data.length;
    const more =
      page.data.length > 0 &&
      offset < MOST &&
      (page.total_count === undefined || offset < page.total_count);
    const marked = await rpc('campaign_signal_found', {
      p_token: next.token,
      p_people: people,
      p_next: offset,
      p_more: more,
    });
    return { checked: next.signal, read: page.data.length, marked, more };
  } catch (error) {
    if (error instanceof UnipileError) {
      console.error('Campaign signals provider error', error.status, error.code, error.detail);
      if (error.retryable) await fail('LinkedIn is busy', error.retryAfterSeconds || 1800);
      else
        await fail(
          error.status === 403 ? 'Needs Sales Navigator access' : 'Could not be read',
          day,
        );
    } else {
      console.error('Campaign signals failed', (error as Error).message);
      await fail('Could not be read', day);
    }
    return { checked: next.signal, failed: true };
  }
}
