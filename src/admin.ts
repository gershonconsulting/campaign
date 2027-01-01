import { inviteUrl, type TeamRole } from './team.ts';

/** Every account of the platform. Shapes match campaign_admin_accounts(). */
export type AdminUser = {
  name: string | null;
  email: string | null;
  linkedin_url: string | null;
  role: string;
  invited_at: string | null;
  joined_at: string | null;
  last_sign_in_at: string | null;
  last_seen_at: string | null;
  signed_in: boolean;
  /** Their unused invitation, when they have one. */
  invitation: string | null;
  invite_sent_at: string | null;
};
export type AdminAccount = {
  id: string;
  name: string;
  /** The administrator's own account: its campaigns open in the app. */
  mine: boolean;
  /** "Stop all sending" is on. */
  stopped: boolean;
  users: AdminUser[];
  linkedin: { name: string; health: string | null; status: string }[];
  campaigns: {
    total: number;
    running: number;
    scheduled: number;
    draft: number;
    paused: number;
    completed: number;
  };
  contacts: number;
  invites: number;
  accepted: number;
  messages: number;
  replies: number;
  last_at: string | null;
};
export type AdminCampaign = {
  id: string;
  /** Started on the sending engine; otherwise still a draft in the app. */
  engine: boolean;
  name: string;
  status: string;
  contacts: number;
  invites: number;
  messages: number;
  replies: number;
  steps: { type: string; text: string }[];
};
export type Invitation = {
  id: string;
  name: string;
  email: string | null;
  role: TeamRole;
  account: string;
  token: string;
  sent_at: string | null;
};
export type AdminInfo = { generated_at: string; accounts: AdminAccount[] };
/** One person, whatever the number of logins they use. */
export type Person = Omit<AdminUser, 'email'> & { emails: string[] };

const plain = (s: string | null) =>
  (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
const latest = (a: string | null, b: string | null) =>
  !a || !b ? a || b : Date.parse(a) > Date.parse(b) ? a : b;

/** Owner logins with the same name in one account are one person (Olivier signs in two ways). */
export function persons(users: AdminUser[]): Person[] {
  const out: Person[] = [];
  for (const { email, ...u } of users) {
    const emails = email ? [email] : [];
    const same =
      u.role === 'owner' && u.signed_in && plain(u.name)
        ? out.find((p) => p.role === 'owner' && p.signed_in && plain(p.name) === plain(u.name))
        : undefined;
    if (same) {
      same.emails.push(...emails);
      same.last_sign_in_at = latest(same.last_sign_in_at, u.last_sign_in_at);
      same.last_seen_at = latest(same.last_seen_at, u.last_seen_at);
    } else out.push({ ...u, emails });
  }
  return out;
}

/** This person's own LinkedIn account, recognised by its name. */
export function linkedInOf(p: Person, a: AdminAccount): { label: string; tone: string } {
  const own = a.linkedin.find((s) => plain(s.name) === plain(p.name));
  if (own)
    return own.health === 'connected'
      ? { label: 'Connected', tone: 'connected' }
      : { label: 'To reconnect', tone: 'paused' };
  return { label: 'Not connected', tone: 'draft' };
}

export const ROLE_LABEL: Record<string, string> = {
  owner: 'Owner',
  admin: 'Full access',
  viewer: 'Viewer',
  followup: 'Follow-ups only',
};

/** "14 running"-style parts, leaving out the zeros. */
export const campaignLine = (c: AdminAccount['campaigns']) =>
  (['scheduled', 'draft', 'paused', 'completed'] as const)
    .filter((k) => c[k])
    .map((k) => `${c[k]} ${k === 'draft' && c[k] > 1 ? 'drafts' : k}`)
    .join(' · ');

export function totals(accounts: AdminAccount[]) {
  const people = accounts.flatMap((a) => persons(a.users));
  const add = (f: (a: AdminAccount) => number) => accounts.reduce((s, a) => s + f(a), 0);
  return {
    accounts: accounts.length,
    people: people.length,
    signedIn: people.filter((p) => p.signed_in).length,
    campaigns: add((a) => a.campaigns.total),
    running: add((a) => a.campaigns.running),
    scheduled: add((a) => a.campaigns.scheduled),
    invites: add((a) => a.invites),
    accepted: add((a) => a.accepted),
    messages: add((a) => a.messages),
    replies: add((a) => a.replies),
  };
}

export type Language = 'en' | 'fr';
/** The invitation as proposed; it can be changed before it is sent. */
export function invitationText(p: Invitation, campaigns: number, origin: string, lang: Language) {
  const first = p.name.split(' ')[0],
    link = inviteUrl(origin, p.token),
    helper = p.role === 'followup';
  return lang === 'fr'
    ? {
        subject: `Campaign by Gershon.AI - ${p.account} - Votre invitation - ${p.name}`,
        text: `Bonjour ${first},

${
  helper
    ? `Vous pouvez maintenant aider au suivi des réponses de ${p.account} dans Campaign.`
    : `Votre compte Campaign pour ${p.account} est prêt. Campaign envoie pour vous vos invitations et vos relances LinkedIn.${campaigns ? ' Votre première campagne est déjà préparée.' : ''}`
}

1. Ouvrez votre lien personnel : ${link}
2. Connectez-vous avec votre propre compte LinkedIn.

${helper ? '' : 'Rien ne part de votre compte LinkedIn tant que vous n’avez pas vérifié les messages et lancé la campagne. '}Le lien est personnel et fonctionne pour un seul compte LinkedIn.

Olivier`,
      }
    : {
        subject: `Campaign by Gershon.AI - ${p.account} - Your invitation - ${p.name}`,
        text: `Hi ${first},

${
  helper
    ? `You can now help with the follow-ups of ${p.account} in Campaign.`
    : `Your Campaign account for ${p.account} is ready. Campaign sends your LinkedIn invitations and follow-ups for you.${campaigns ? ' Your first campaign is already prepared.' : ''}`
}

1. Open your personal link: ${link}
2. Sign in with your own LinkedIn account.

${helper ? '' : 'Nothing is sent from your LinkedIn account until you have checked the messages and started the campaign. '}The link is personal and works for one LinkedIn account.

Olivier`,
      };
}
