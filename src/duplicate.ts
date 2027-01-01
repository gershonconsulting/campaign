import { newStep, uid, type Campaign, type Data, type Step } from './model.ts';

/** One step of a campaign as it was written, whichever tool ran it. */
export type SentStep = {
  type: 'visit' | 'invite' | 'acceptance' | 'message' | 'inmail' | 'other';
  /** Wait before the step; for "acceptance", how long the invitation stays open. */
  hours: number;
  text: string;
  subject?: string;
  label?: string;
  attachment?: boolean;
  /** Set on steps outside the main path: who follows it. */
  path?: string;
};
export type CampaignMessages = {
  source: 'campaign' | 'botdog';
  accept_days: number | null;
  personalised: number;
  steps: SentStep[] | null;
};
export type PersonMessage = {
  type: string;
  hours: number;
  text: string;
  sent_at: string | null;
  /** Both missing until the database can change one person's text. */
  position?: number;
  editable?: boolean;
};
/** A step with what one person gets: when it went out, and whether the text can still change. */
export type PersonStep = SentStep &
  Partial<Pick<PersonMessage, 'sent_at' | 'position' | 'editable'>>;

const NAMES: Record<string, string> = {
  first_name: 'firstName',
  last_name: 'lastName',
  Country: 'country',
  City: 'city',
};
/** {{first_name|there}} -> {{firstName | there}} */
export const appVariables = (text: string) =>
  text.replace(/\{\{\s*([^{}|]+?)\s*(?:\|([^{}]*))?\}\}/g, (_m, name: string, fallback?: string) =>
    fallback?.trim()
      ? `{{${NAMES[name] || name} | ${fallback.trim()}}}`
      : `{{${NAMES[name] || name}}}`,
  );

/** The sequence with the texts one person really gets. `messages` holds only the invitations and
 * messages, in the same order as the steps. */
export function personalSteps(steps: SentStep[], messages: PersonMessage[]): PersonStep[] {
  let at = 0;
  return steps.map((s) => {
    if (s.type !== 'invite' && s.type !== 'message') return s;
    const m = messages[at++];
    return m
      ? { ...s, text: m.text, sent_at: m.sent_at, position: m.position, editable: m.editable }
      : s;
  });
}

/** "after 2 hours", "after 3 days", "right away" */
export function delay(hours: number): string {
  if (!hours) return 'right away';
  const days = hours % 24 === 0,
    v = days ? hours / 24 : hours;
  return `after ${v} ${days ? 'day' : 'hour'}${v === 1 ? '' : 's'}`;
}

/** Written steps -> an editable sequence, and what could not be carried over. */
export function editableSteps(m: CampaignMessages): { steps: Step[]; notes: string[] } {
  const all = m.steps || [],
    main = all.filter((s) => !s.path),
    steps: Step[] = [],
    notes: string[] = [];
  const wait = (hours: number) => hours > 0 && steps.push({ ...newStep('wait'), hours });
  main.forEach((s, i) => {
    if (s.type === 'other') {
      notes.push(`The step "${s.label || 'Other'}" does not exist here and was left out.`);
      return;
    }
    if (s.type === 'acceptance') {
      steps.push({ ...newStep('acceptance'), hours: s.hours || 336 });
      return;
    }
    wait(s.hours);
    steps.push({
      ...newStep(s.type),
      body: appVariables(s.text),
      ...(s.type === 'inmail' ? { subject: appVariables(s.subject || '') } : {}),
    });
    if (s.attachment) notes.push('The attached document is not copied.');
    if (s.type === 'invite' && main[i + 1]?.type !== 'acceptance')
      steps.push({ ...newStep('acceptance'), hours: (m.accept_days || 14) * 24 });
  });
  steps.push(newStep('end'));
  const paths = [...new Set(all.map((s) => s.path).filter(Boolean))];
  if (paths.length) notes.push(`Only the main path is copied, not: ${paths.join(', ')}.`);
  if (m.personalised)
    notes.push(
      `${m.personalised} ${m.personalised === 1 ? 'person has' : 'people have'} their own text; the copy starts from the general text.`,
    );
  if (main.some((s) => s.type === 'inmail'))
    notes.push('InMails cannot be sent from Campaign yet: replace that step before starting.');
  if (!main.some((s) => s.type === 'message'))
    notes.push('Add at least one message: a campaign cannot start without one yet.');
  return { steps, notes };
}

/** A new draft with these steps. Prospects are never copied: nobody is contacted twice. */
export function draftFrom(data: Data, name: string, steps: Step[], from?: Campaign): Campaign {
  const clientId = from?.clientId || data.clients[0]?.id || '';
  const sender =
    data.senders.find((s) => s.id === from?.senderId) ||
    data.senders.find((s) => s.clientId === clientId);
  const base: Campaign = from
    ? structuredClone(from)
    : {
        id: '',
        name: '',
        clientId,
        senderId: sender?.id || '',
        status: 'Draft',
        steps: [],
        priority: false,
        createdAt: '',
        startAt: '',
        endAt: '',
        dailyCap: 20,
        timezone: sender?.timezone || 'Europe/Paris',
        workStart: 9,
        workEnd: 18,
        workDays: [1, 2, 3, 4, 5],
        autoFeed: false,
      };
  return {
    ...base,
    id: uid(),
    name: name.trim(),
    status: 'Draft',
    steps: steps.map((s) => ({ ...structuredClone(s), id: uid() })),
    createdAt: new Date().toISOString(),
    // Dates and prospect lists belong to the original campaign.
    startedAt: undefined,
    startAt: '',
    endAt: '',
    priority: false,
    autoFeed: false,
    prospectLists: undefined,
  };
}
