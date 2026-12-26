/** Who else can open this workspace. Shapes match campaign_me() and campaign_team_list(). */
export type Access = { workspace: string; role: 'owner' | 'admin' | 'viewer' | 'followup' };
export type TeamRole = 'followup' | 'full';
export type Teammate = {
  id: string;
  name: string;
  linkedin_url: string;
  email: string | null;
  role: TeamRole;
  /** Present until the link has been used. */
  token: string | null;
  joined_at: string | null;
  joined_as: string | null;
  me: boolean;
};
export type Line = { mine: boolean; at: string; text: string; files: number };

export const ROLES: Record<TeamRole, { label: string; help: string }> = {
  followup: {
    label: 'Follow-ups',
    help: 'Sees who replied, reads those conversations and marks people as done. Cannot write to anyone, and sees nothing else.',
  },
  full: {
    label: 'Full',
    help: 'Everything you can do: campaigns, contacts, sending, settings and this team list.',
  },
};

const TOKEN = /^[0-9a-f]{64}$/;
/** The personal code in an invitation address, or nothing. */
export function inviteToken(search: string): string {
  const t = new URLSearchParams(search).get('invite') || '';
  return TOKEN.test(t) ? t : '';
}
export const inviteUrl = (origin: string, token: string) => `${origin}/?invite=${token}`;

export function inviteText(m: Teammate, workspace: string, origin: string): string {
  const what =
    m.role === 'full' ? 'You now have full access to' : 'You can now help with the follow-ups of';
  return `Hi ${m.name.split(' ')[0]},

${what} ${workspace} in Campaign by Gershon.AI.

1. Open your personal link: ${inviteUrl(origin, m.token || '')}
2. Sign in with your own LinkedIn account.

The link is personal and works for one LinkedIn account.`;
}
