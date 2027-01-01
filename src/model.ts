import type { Workflow } from './workflow.ts';
import type { ProspectList } from '../supabase/functions/_shared/prospect-lists.ts';
import { campaignProblem, type Brief, type Knowledge } from './knowledge.ts';
import { bookingProblem, type BookingLink } from './booking.ts';
export type Status = 'Draft' | 'Running' | 'Paused' | 'Completed' | 'Archived';
export type StepType =
  'visit' | 'invite' | 'acceptance' | 'wait' | 'message' | 'inmail' | 'company' | 'react' | 'end';
/** Who a step is for: people already connected, or people who are not yet. None = everyone. */
export type Side = 'connected' | 'new';
export type Step = {
  id: string;
  side?: Side;
  type: StepType;
  hours: number;
  body: string;
  variants: string[];
  condition: 'last_from_me' | 'always' | 'new' | 'never_replied';
  subject?: string;
  companyId?: string;
  noBranch?: 'end' | 'withdraw';
};
export type Campaign = {
  id: string;
  name: string;
  clientId: string;
  senderId: string;
  status: Status;
  steps: Step[];
  priority: boolean;
  createdAt: string;
  startedAt?: string;
  startAt: string;
  endAt: string;
  dailyCap: number;
  timezone: string;
  workStart: number;
  workEnd: number;
  workDays: number[];
  autoFeed: boolean;
  prospectLists?: ProspectList[];
  conditionalWorkflow?: Workflow;
  brief?: Brief;
  /** Whose booking link the messages carry. Missing = the sender's own. */
  bookingId?: string;
};
export type Person = {
  id: string;
  firstName: string;
  lastName: string;
  title: string;
  company: string;
  linkedinUrl: string;
  country: string;
  city: string;
  grade: string;
  score: number;
  owner: string;
  language: string;
  connected: boolean;
  source: string;
  radarProspectId?: string;
};
export type Enrollment = {
  id: string;
  campaignId: string;
  personId: string;
  state: string;
  step: number;
  nextAt: string;
  skipReason: string;
};
export type Sender = {
  id: string;
  clientId: string;
  name: string;
  initials: string;
  status: 'Connected' | 'Disconnected';
  accountType: string;
  timezone: string;
  limits: Record<string, number>;
  health?: number;
  providerId?: string;
};
export type Conversation = {
  id: string;
  personId: string;
  senderId: string;
  campaignId: string;
  unread: boolean;
  starred: boolean;
  tags: string[];
  messages: { id: string; direction: 'in' | 'out'; body: string; at: string }[];
};
export type Activity = {
  id: string;
  campaignId: string;
  personId: string;
  type: string;
  at: string;
  detail: string;
};
export type Client = { id: string; name: string; key: string };
export type Data = {
  clients: Client[];
  campaigns: Campaign[];
  people: Person[];
  enrollments: Enrollment[];
  senders: Sender[];
  conversations: Conversation[];
  activities: Activity[];
  blacklist: { id: string; clientId: string; kind: string; value: string }[];
  snippets: { id: string; title: string; body: string }[];
  settings: {
    timezone: string;
    digest: boolean;
    notifications: boolean;
    killSwitch: boolean;
    /** Offer Radar as a prospect source. Workspaces saved before this choice existed use it. */
    radar?: boolean;
    /** Where prospects book a time, per person. */
    bookingLinks?: BookingLink[];
  };
  templates: { id: string; name: string; steps: Step[] }[];
  /** Value proposition and ICP, by client id. */
  knowledge?: Record<string, Knowledge>;
};
export const usesRadar = (d: Data) => d.settings.radar !== false;
export const uid = () => crypto.randomUUID();
export const stepLabels: Record<StepType, string> = {
  visit: 'Visit profile',
  invite: 'Send invitation',
  acceptance: 'Wait for acceptance',
  wait: 'Wait',
  message: 'Send message',
  inmail: 'Send InMail',
  company: 'Invite to follow company',
  react: 'React to latest post',
  end: 'End sequence',
};
export const safeLimits: Record<string, number> = {
  invite: 20,
  visit: 60,
  message: 50,
  inmail: 15,
  company: 30,
  react: 20,
};
export const maxLimits: Record<string, number> = {
  invite: 25,
  visit: 150,
  message: 80,
  inmail: 30,
  company: 100,
  react: 40,
};
export function newStep(type: StepType): Step {
  return {
    id: uid(),
    type,
    hours: type === 'acceptance' ? 336 : type === 'wait' ? 24 : 0,
    body: type === 'message' ? 'Hi {{firstName | there}}, thanks for connecting.' : '',
    variants: [],
    condition: 'last_from_me',
    noBranch: 'end',
  };
}
export const sideLabels: Record<Side, string> = {
  new: 'Not connected yet',
  connected: 'Already connected',
};
export const sideSteps = (steps: Step[], side?: Side) => steps.filter((s) => s.side === side);
export const hasSides = (steps: Step[]) => steps.some((s) => s.side);
/**
 * Turns one sequence into the tree: what comes before the invitation stays common, the rest
 * is for people not connected yet, and people already connected get their own messages.
 */
export function splitSides(steps: Step[]): Step[] {
  if (hasSides(steps)) return steps;
  const body = steps.filter((s) => s.type !== 'end'),
    at = body.findIndex((s) => s.type === 'invite');
  const first = body.findIndex((s) => s.type !== 'visit'),
    cut = at >= 0 ? at : first < 0 ? body.length : first,
    common = body.slice(0, cut),
    rest = body.slice(cut);
  const known = { ...newStep('message'), body: KNOWN };
  const to = (side: Side, list: Step[]) => list.map((s) => ({ ...s, side }));
  const sides =
    at >= 0
      ? [...to('new', rest), ...to('connected', [known])]
      : [
          ...to('new', [newStep('invite'), newStep('acceptance'), newStep('message')]),
          ...to('connected', rest.length ? rest : [known]),
        ];
  return [...common, ...sides, newStep('end')];
}
const KNOWN =
  'Hi {{firstName | there}}, we have been connected here for a while. How are things at {{company | your company}}?';
/** Why a tree cannot run, or ''. */
function sidesProblem(steps: Step[]): string {
  const first = steps.findIndex((s) => s.side);
  if (first < 0) return '';
  if (steps.slice(first).some((s) => !s.side && s.type !== 'end'))
    return 'Steps for everyone must come before the two sides.';
  if (steps.slice(0, first).some((s) => s.type !== 'visit'))
    return 'Only a profile visit can come before the two sides.';
  if (sideSteps(steps, 'connected').some((s) => ['invite', 'acceptance'].includes(s.type)))
    return 'People already connected cannot be invited. Remove that step from their side.';
  const fresh = sideSteps(steps, 'new');
  const invite = fresh.findIndex((s) => s.type === 'invite'),
    message = fresh.findIndex((s) => s.type === 'message');
  if (message >= 0 && (invite < 0 || invite > message))
    return 'People not connected yet need an invitation before their first message.';
  return '';
}
export function templateSteps(name: string): Step[] {
  if (name === 'Message connections') return [newStep('visit'), newStep('message'), newStep('end')];
  if (name === 'Invite only')
    return [newStep('visit'), newStep('invite'), newStep('acceptance'), newStep('end')];
  return splitSides([
    newStep('visit'),
    newStep('invite'),
    newStep('acceptance'),
    { ...newStep('wait'), hours: 2 },
    newStep('message'),
    newStep('wait'),
    {
      ...newStep('message'),
      body: 'Hi {{firstName | there}}, just following up. Is this relevant to your work at {{company | your company}}?',
    },
    newStep('end'),
  ]);
}
export function normalizeUrl(input: string): string {
  try {
    const u = new URL(input.trim().startsWith('http') ? input.trim() : `https://${input.trim()}`);
    if (
      !['linkedin.com', 'www.linkedin.com'].includes(u.hostname.toLowerCase()) ||
      !/^\/in\/[^/]+\/?$/.test(u.pathname)
    )
      return '';
    return `https://www.linkedin.com${u.pathname.replace(/\/$/, '').toLowerCase()}`;
  } catch {
    return '';
  }
}
export function renderVariables(
  text: string,
  p: Partial<Person>,
  sender?: Sender,
  bookingLink = '',
): { text: string; missing: string[] } {
  const values: Record<string, string> = {
    firstName: p.firstName || '',
    lastName: p.lastName || '',
    fullName: `${p.firstName || ''} ${p.lastName || ''}`.trim(),
    company: p.company || '',
    currentCompany: p.company || '',
    title: p.title || '',
    city: p.city || '',
    country: p.country || '',
    senderFirstName: sender?.name.split(' ')[0] || '',
    senderFullName: sender?.name || '',
    bookingLink,
  };
  const missing: string[] = [];
  return {
    text: text.replace(/\{\{\s*([^{}|]+?)(?:\s*\|\s*([^{}]*))?\s*\}\}/g, (_m, key, fallback) => {
      const value = values[key.trim()] || fallback?.trim();
      if (!value) missing.push(key.trim());
      return value || `[${key.trim()} missing]`;
    }),
    missing,
  };
}
export function importPeople(data: Data, campaign: Campaign, rows: Partial<Person>[]) {
  const people = [...data.people],
    enrollments = [...data.enrollments];
  let added = 0,
    duplicate = 0,
    invalid = 0,
    blocked = 0;
  for (const row of rows) {
    const url = normalizeUrl(row.linkedinUrl || '');
    if (!url) {
      invalid++;
      continue;
    }
    if (
      data.blacklist.some(
        (b) =>
          (!b.clientId || b.clientId === campaign.clientId) &&
          (b.kind === 'profile'
            ? normalizeUrl(b.value) === url
            : b.kind === 'company'
              ? (row.company || '').toLowerCase().includes(b.value.toLowerCase())
              : (row.title || '').toLowerCase().includes(b.value.toLowerCase())),
      )
    ) {
      blocked++;
      continue;
    }
    let person = people.find((p) => normalizeUrl(p.linkedinUrl) === url);
    if (
      person &&
      enrollments.some(
        (e) => e.personId === person!.id && data.campaigns.some((c) => c.id === e.campaignId),
      )
    ) {
      duplicate++;
      continue;
    }
    if (!person) {
      person = {
        id: uid(),
        firstName: '',
        lastName: '',
        title: '',
        company: '',
        country: '',
        city: '',
        grade: '',
        score: 0,
        owner: '',
        language: '',
        connected: false,
        source: 'CSV',
        ...row,
        linkedinUrl: url,
      };
      people.push(person);
    }
    enrollments.push({
      id: uid(),
      campaignId: campaign.id,
      personId: person.id,
      state: 'queued',
      step: 0,
      nextAt: '',
      skipReason: '',
    });
    added++;
  }
  return { people, enrollments, added, duplicate, invalid, blocked };
}
export function validateCampaign(c: Campaign, d: Data) {
  const errors: string[] = [];
  if (!c.name.trim()) errors.push('Give this campaign a name.');
  const knowledge = campaignProblem(d, c);
  if (knowledge) errors.push(knowledge);
  if (!c.senderId || !d.senders.some((s) => s.id === c.senderId && s.status === 'Connected'))
    errors.push('Connect a LinkedIn sender before starting.');
  if (!d.enrollments.some((e) => e.campaignId === c.id && e.state !== 'skipped'))
    errors.push('Add at least one prospect.');
  if (c.workStart >= c.workEnd || c.workDays.length === 0)
    errors.push('Choose valid working hours and at least one active day.');
  if (c.endAt && new Date(c.endAt) <= new Date(c.startAt || Date.now()))
    errors.push('End date must be after the start date.');
  if (c.dailyCap < 1 || c.dailyCap > 40)
    errors.push('Daily invitation cap must be between 1 and 40.');
  if (!c.steps.length || c.steps.at(-1)?.type !== 'end')
    errors.push('Finish the sequence with an End step.');
  const sides = sidesProblem(c.steps);
  if (sides) errors.push(sides);
  const booking = bookingProblem(d, c);
  if (booking) errors.push(booking);
  for (const s of c.steps) {
    if (['message', 'inmail'].includes(s.type) && !s.body.trim())
      errors.push('Every message needs text.');
    if (s.type === 'company' && !s.companyId?.trim())
      errors.push('Company invitations need a company ID.');
    if (s.type === 'inmail' && !s.subject?.trim()) errors.push('InMails need a subject.');
    if (
      (s.type === 'wait' || s.type === 'acceptance') &&
      (!Number.isFinite(s.hours) || s.hours <= 0)
    )
      errors.push('Waits must have a positive duration.');
    for (const body of [s.body, ...s.variants]) {
      if (body.length > (s.type === 'invite' ? 300 : 4000))
        errors.push(`${stepLabels[s.type]} exceeds the character limit.`);
      for (const e of d.enrollments.filter((e) => e.campaignId === c.id)) {
        const p = d.people.find((p) => p.id === e.personId);
        if (
          p &&
          renderVariables(
            body,
            p,
            d.senders.find((x) => x.id === c.senderId),
          ).missing.some((x) => x !== 'bookingLink') // said above
        )
          errors.push('Some variables have no value. Add fallbacks in the sequence.');
      }
    }
  }
  return [...new Set(errors)];
}
export function metrics(d: Data, campaignId?: string, days = 30, clientId = '') {
  const ids = new Set(
    d.campaigns
      .filter((c) => (!campaignId || c.id === campaignId) && (!clientId || c.clientId === clientId))
      .map((c) => c.id),
  );
  const cutoff = Date.now() - days * 86400000;
  const a = d.activities.filter((a) => ids.has(a.campaignId) && new Date(a.at).getTime() >= cutoff);
  const count = (type: string) => a.filter((x) => x.type === type).length;
  const invited = count('invitation.sent'),
    accepted = count('invitation.accepted'),
    messages = count('message.sent'),
    replies = count('reply.received');
  return {
    invited,
    accepted,
    messages,
    replies,
    acceptance: invited ? Math.round((accepted / invited) * 100) : 0,
    replyRate: messages ? Math.round((replies / messages) * 100) : 0,
    interested: d.conversations.filter(
      (c) => ids.has(c.campaignId) && c.tags.includes('Interested'),
    ).length,
  };
}
