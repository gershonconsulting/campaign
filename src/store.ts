import { createClient } from '@supabase/supabase-js';
import type { Data } from './model';
import { emptyWorkspace, migrateLocalDrafts } from './workspace';
import type { EngineLive } from './live';
import type { FollowUp, People, Results } from './results';
import type { CampaignMessages, PersonMessage } from './duplicate';
import { linkedInEnabled, noAccess } from './signin';
const env = (import.meta as ImportMeta & { env: Record<string, string> }).env;
export const supabase =
  env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY
    ? createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY)
    : null;
export const isLocal = !supabase;
const key = 'gershon-campaign-drafts-v2';
export async function loadData(): Promise<{ data: Data; revision: number }> {
  if (!supabase) {
    try {
      const saved = localStorage.getItem(key);
      if (saved) return { data: JSON.parse(saved), revision: 0 };
      const previous = localStorage.getItem('gershon-campaign-demo-v1');
      if (previous) {
        const data = migrateLocalDrafts(JSON.parse(previous));
        localStorage.setItem(key, JSON.stringify(data));
        return { data, revision: 0 };
      }
    } catch {}
    return { data: emptyWorkspace(), revision: 0 };
  }
  // First LinkedIn sign-in: open the workspace this LinkedIn email was given.
  const { data: auth } = await supabase.auth.getSession();
  if (auth.session?.user.identities?.some((i) => i.provider === 'linkedin_oidc')) {
    const { data: allowed, error: claim } = await supabase.rpc('campaign_claim_access');
    if (claim) throw claim;
    if (!allowed) throw new Error(noAccess(auth.session.user.email));
  }
  const { data, error } = await supabase.rpc('campaign_snapshot');
  if (error) throw error;
  return data;
}
/** True once the LinkedIn provider is switched on in Supabase Auth, so the button
 * never appears before it works. */
export async function linkedInReady(): Promise<boolean> {
  if (!supabase) return false;
  try {
    const r = await fetch(`${env.VITE_SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: env.VITE_SUPABASE_ANON_KEY },
    });
    return r.ok && linkedInEnabled(await r.json());
  } catch {
    return false;
  }
}
export async function signInWithLinkedIn(): Promise<string> {
  const { error } = await supabase!.auth.signInWithOAuth({
    provider: 'linkedin_oidc',
    options: { redirectTo: location.origin, scopes: 'openid profile email' },
  });
  return error?.message ?? '';
}
export async function saveData(data: Data, revision: number): Promise<number> {
  if (!supabase) {
    localStorage.setItem(key, JSON.stringify(data));
    return revision;
  }
  const { data: next, error } = await supabase.rpc('campaign_save', {
    p_data: data,
    p_revision: revision,
  });
  if (error) throw error;
  return next;
}
async function invokeAction(endpoint: string, action: string, payload: unknown) {
  if (!supabase) throw new Error('Sign in to the connected workspace to use this action.');
  const { data, error } = await supabase.functions.invoke(endpoint, {
    body: { action, payload },
  });
  if (error) {
    if (error.context instanceof Response) {
      const body = await error.context.json().catch(() => null);
      if (body?.error) throw new Error(body.error);
    }
    throw error;
  }
  if (data.error) throw new Error(data.error);
  return data;
}
export const providerAction = (action: string, payload: unknown) =>
  invokeAction('campaign-api', action, payload);
export const listAction = (action: string, payload: unknown) =>
  invokeAction('campaign-lists', action, payload);

/** Real campaigns and senders from the sending engine. Signed-in members only;
 * local drafts have no engine, so this resolves to null there. */
export async function engineLive(): Promise<EngineLive | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('campaign_engine_live');
  if (error) throw error;
  return data as EngineLive;
}

async function read<T>(name: string, args?: Record<string, unknown>): Promise<T | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data as T;
}
/** Results of every campaign, including the earlier ones sent with Botdog. */
export const results = () => read<Results>('campaign_results');
/** People who replied: names and links only, never what they wrote. */
export const followUps = () => read<FollowUp[]>('campaign_followups');
export const campaignPeople = (id: string, state: string, search: string, offset: number) =>
  read<People>('campaign_people', {
    p_campaign: id,
    p_state: state,
    p_search: search,
    p_offset: offset,
  });
/** The sequence of a campaign as it was written. */
export const campaignMessages = (id: string) =>
  read<CampaignMessages>('campaign_messages', { p_campaign: id });
/** What one person receives, step by step. */
export const personMessages = (id: string) =>
  read<PersonMessage[]>('campaign_person_messages', { p_contact: id });
export async function markFollowUps(items: FollowUp[], done: boolean) {
  for (const source of ['campaign', 'botdog']) {
    const ids = items.filter((x) => x.source === source).map((x) => x.id);
    if (ids.length)
      await read('campaign_followup_done', { p_source: source, p_ids: ids, p_done: done });
  }
}
/** Whose workspace this is. */
export async function workspaceName(): Promise<string> {
  if (!supabase) return 'Local drafts';
  const { data } = await supabase.rpc('campaign_me');
  return data?.workspace || 'Workspace';
}
