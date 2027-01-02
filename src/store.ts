import type { AdminCampaign, AdminInfo, Invitation } from './admin';
import type { InviteUsage } from './inviteUsage';
import type { TitleRow } from './overview';
import type { PersonaLead } from './personas';
import type { Choices, SignalLeads, SignalsInfo } from './signals';
import { createClient } from '@supabase/supabase-js';
import type { Data } from './model';
import { emptyWorkspace, migrateLocalDrafts } from './workspace';
import type { EngineLive } from './live';
import type { FollowUp, Level, People, Results } from './results';
import type { CampaignMessages, PersonMessage } from './duplicate';
import { linkedInEnabled, noAccess } from './signin';
import { inviteToken, type Access, type Line, type Teammate, type TeamRole } from './team';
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
/** Results of every campaign, including the earlier ones. */
export const results = () => read<Results>('campaign_results');
/** People who replied: names and links only, never what they wrote. */
export const followUps = () => read<FollowUp[]>('campaign_followups');
/** People of the visible campaigns by campaign and job title, for the Personas page. */
export const personaRows = () => read<TitleRow[]>('campaign_personas');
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
/** Changes the text of one person. Refused once it has gone out. */
export const savePersonText = (id: string, position: number, text: string) =>
  read('campaign_person_text', { p_contact: id, p_position: position, p_text: text });
export async function markFollowUps(items: FollowUp[], done: boolean) {
  for (const source of ['campaign', 'botdog']) {
    const ids = items.filter((x) => x.source === source).map((x) => x.id);
    if (ids.length)
      await read('campaign_followup_done', { p_source: source, p_ids: ids, p_done: done });
  }
}
/** Corrects one rating by hand; null goes back to the automatic one. */
export const rateReply = (p: FollowUp, kind: 'fit' | 'interest', value: Level | null) =>
  read('campaign_reply_rate', { p_source: p.source, p_id: p.id, p_kind: kind, p_value: value });

// An invitation is remembered across the trip to LinkedIn's sign-in page.
const INVITE = 'gershon-campaign-invite';
if (typeof location !== 'undefined') {
  const token = inviteToken(location.search);
  if (token) {
    sessionStorage.setItem(INVITE, token);
    history.replaceState(null, '', location.pathname + location.hash);
  }
}
export const invited = () => !!supabase && !!sessionStorage.getItem(INVITE);

/** Which workspace this person opens, and what they may do there. A first sign-in
 * uses the personal invitation link or the LinkedIn email that was given access. */
export async function openAccess(): Promise<Access> {
  if (!supabase) return { workspace: 'Local drafts', role: 'owner' };
  let me = await read<Access>('campaign_me');
  if (!me) {
    const { data: auth } = await supabase.auth.getSession();
    const joined =
      (await read<boolean>('campaign_team_join', {
        p_token: sessionStorage.getItem(INVITE),
      })) || (await read<boolean>('campaign_claim_access'));
    if (joined) me = await read<Access>('campaign_me');
    if (!me)
      throw new Error(
        invited()
          ? 'This invitation was already used or has been withdrawn. Ask for a new one.'
          : noAccess(auth.session?.user.email),
      );
  }
  sessionStorage.removeItem(INVITE);
  return me;
}

/** Whether this login may open the Admin page. The server checks again on every read. */
export const isAdmin = () =>
  read<boolean>('campaign_is_admin').then(
    (r) => r === true,
    () => false,
  );
/** Invitations sent per LinkedIn account: this workspace's, or every account for the administrator. */
export const inviteUsage = () => read<InviteUsage[]>('campaign_invite_usage');
export const adminInviteUsage = () => read<InviteUsage[]>('campaign_admin_invite_usage');
export const adminAccounts = () => read<AdminInfo>('campaign_admin_accounts');
export const adminCampaigns = (workspace: string) =>
  read<AdminCampaign[]>('campaign_admin_campaigns', { p_workspace: workspace });
/** Gives access and returns the invitation's id. No email is sent by this. */
export const adminInvite = (p: {
  workspace: string;
  account: string;
  name: string;
  linkedin: string;
  email: string;
  role: TeamRole;
}) =>
  read<string>('campaign_admin_invite', {
    p_workspace: p.workspace || null,
    p_account: p.account,
    p_name: p.name,
    p_linkedin: p.linkedin,
    p_email: p.email,
    p_role: p.role,
  });
export const adminInvitation = (id: string) =>
  read<Invitation>('campaign_admin_invitation', { p_id: id });
export const adminInvitationEmail = (id: string, email: string) =>
  read('campaign_admin_invitation_email', { p_id: id, p_email: email });
export const inviteReady = () =>
  invokeAction('campaign-invite', 'ready', {}).then(
    (r) => r?.ready === true,
    () => false,
  );
export const sendInvitation = (payload: {
  id: string;
  subject: string;
  text: string;
  attempt: string;
}) => invokeAction('campaign-invite', 'send', payload);

export const teamList = () => read<Teammate[]>('campaign_team_list');
export const teamInvite = (name: string, linkedin: string, email: string, role: TeamRole) =>
  read<string>('campaign_team_invite', {
    p_name: name,
    p_linkedin: linkedin,
    p_email: email,
    p_role: role,
  });
export const teamSetRole = (id: string, role: TeamRole) =>
  read('campaign_team_role', { p_id: id, p_role: role });
export const teamRemove = (id: string) => read('campaign_team_remove', { p_id: id });

export class RetryLater extends Error {
  constructor(public seconds: number) {
    super('LinkedIn is busy. Try again in a minute.');
  }
}
/** Reads one conversation from LinkedIn now. It is not kept anywhere. */
export async function readConversation(p: FollowUp): Promise<Line[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.functions.invoke('campaign-conversation', {
    body: { source: p.source, id: p.id },
  });
  if (!error) return data.messages;
  const body =
    error.context instanceof Response ? await error.context.json().catch(() => null) : null;
  if (body?.retry) throw new RetryLater(body.retry);
  throw new Error(body?.error || 'The conversation could not be loaded. Try again in a minute.');
}

/** Marketing material: the text messages are written from. */
export type MaterialInfo = { id: string; name: string; chars: number; created_at: string };
const materialKey = 'gershon-campaign-materials-v1';
type LocalMaterial = MaterialInfo & { client: string; body: string };
const localMaterials = (): LocalMaterial[] => JSON.parse(localStorage.getItem(materialKey) || '[]');
export async function materials(clientId: string): Promise<MaterialInfo[]> {
  if (!supabase) return localMaterials().filter((m) => m.client === clientId);
  const { data, error } = await supabase
    .from('campaign_materials')
    .select('id,name,chars,created_at')
    .eq('client_id', clientId)
    .order('created_at');
  if (error) throw error;
  return data;
}
export async function addMaterial(clientId: string, name: string, body: string) {
  if (supabase) {
    await read('campaign_material_add', { p_client: clientId, p_name: name, p_body: body });
    return;
  }
  const added: LocalMaterial = {
    id: crypto.randomUUID(),
    client: clientId,
    name,
    body,
    chars: body.length,
    created_at: new Date().toISOString(),
  };
  localStorage.setItem(materialKey, JSON.stringify([...localMaterials(), added]));
}
export async function removeMaterial(id: string) {
  if (supabase) await read('campaign_material_remove', { p_id: id });
  else
    localStorage.setItem(materialKey, JSON.stringify(localMaterials().filter((m) => m.id !== id)));
}
/** Texts proposed from the knowledge and the material. Nothing is changed or sent. */
export const writerAction = (action: string, payload: unknown) =>
  invokeAction('campaign-writer', action, payload);
/** Whether this member can have a campaign drafted: false without the key, or on an older writer. */
export const writerReady = () =>
  writerAction('ready', {}).then(
    (r) => r?.ready === true,
    () => false,
  );
/** Reads the website, the member's own LinkedIn profile or their Sales Navigator leads. */
export type LeadList = { id: string; name: string; count: number };
const collect = (action: string, payload: unknown) =>
  invokeAction('campaign-onboarding', action, payload);
export const readSite = (clientId: string, url: string): Promise<{ site: string }> =>
  collect('website', { clientId, url });
export const readOwnProfile = (clientId: string): Promise<{ slug: string; name: string }> =>
  collect('profile', { clientId });
export const leadLists = (): Promise<{ lists: LeadList[] }> => collect('lists', {});
export const collectLeads = (source: {
  list?: string;
  url?: string;
}): Promise<{ leads: PersonaLead[]; total: number }> => collect('leads', source);
/** The member's own Radar: connected or not, and how many prospects are ready. */
export type RadarStatus = { connected: boolean; prospects: number; top: number };
export const radarStatus = () => read<RadarStatus>('campaign_radar_status');
/** The people Sales Navigator recommends to the member, as Radar last read them: no names. */
export type PersonaLeads = { connected: boolean; at: string | null; leads: PersonaLead[] };
export const personaLeads = () => read<PersonaLeads>('campaign_persona_leads');
/** The signals this workspace chose, and what was found. Local drafts keep the choice only. */
const signalKey = 'gershon-campaign-signals-v1';
export async function signalsInfo(): Promise<SignalsInfo> {
  const info = await read<SignalsInfo>('campaign_signals');
  const choices = () => JSON.parse(localStorage.getItem(signalKey) || '{}') as Choices;
  return info || { choices: choices(), lists: 0, counts: {}, checks: {} };
}
export async function saveSignals(choices: Choices) {
  if (supabase) await read('campaign_signals_save', { p_choices: choices });
  else localStorage.setItem(signalKey, JSON.stringify(choices));
}
export const signalLeads = (signal: string, search: string, offset: number) =>
  read<SignalLeads>('campaign_signal_leads', {
    p_signal: signal,
    p_search: search,
    p_offset: offset,
  });
export const markSignal = (contact: string, signal: string, on: boolean) =>
  read('campaign_signal_mark', { p_contact: contact, p_signal: signal, p_on: on });
export async function memberName(): Promise<string> {
  if (!supabase) return 'You';
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  return user?.user_metadata?.full_name || user?.user_metadata?.name || user?.email || 'You';
}
