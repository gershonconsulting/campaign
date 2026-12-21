import type { Campaign } from './model.ts';

export const cc03Name = '34 - CC03 US Expansion — Email Follow-up | Olivier Attia';

const firstMessageCondition = 'If it is a new conversation or if the last message is from you';
const followUpCondition = 'If the last message is the previous message you sent in this campaign';
const emailReminder = `Hi, I recently emailed you about your company's US expansion and how Gershon Consulting could help you reach the right US decision-makers. I wanted to make sure my note reached you.
If you've already replied, please disregard this message. Otherwise, please reply to my email from olivier@gershonconsulting.com so we can continue the conversation there.
BD32`;
const thanksForConnecting = `Hi, thanks for connecting. I sent you an email about your company's US expansion and how Gershon Consulting could help you reach the right US decision-makers.
If you've already replied, please disregard this message. Otherwise, please reply to my email from olivier@gershonconsulting.com so we can continue the conversation there.
BD32`;
const secondMessage = `Hi, just checking that my email reached you. Would comparing notes on how other international companies built their first US pipeline be useful for your plans?
Please reply to olivier@gershonconsulting.com and we can take it from there. If you've already answered my email, please disregard this message.
BD32`;
const finalMessage = `Hi, one last follow-up here. If the timing isn't right for a conversation about your US expansion, a quick 'later' by email is absolutely fine. If a colleague handles this, I'd appreciate a pointer.
Please reply to olivier@gershonconsulting.com. If you've already replied, please disregard this message.
BD32`;

type ReferenceStage = { title: string; detail?: string; copy?: string };

export type ReferenceSequence = {
  layout?: 'radar-prospects';
  audienceSource?: string;
  routes: { title: string; stages: ReferenceStage[]; outcome?: string }[];
  sender: string;
  priorityShare?: number;
  withdrawalDays: number;
  sourceProspectCount: number;
  senderLimits?: { invitations: number; profileVisits: number; messages: number };
};

function messages(wait: string, firstMessage: string): ReferenceStage[] {
  return [
    { title: wait },
    { title: 'Send LinkedIn message 1', detail: firstMessageCondition, copy: firstMessage },
    { title: 'Wait 4 days' },
    { title: 'Send LinkedIn message 2', detail: followUpCondition, copy: secondMessage },
    { title: 'Wait 7 days' },
    { title: 'Send LinkedIn message 3', detail: followUpCondition, copy: finalMessage },
  ];
}

export function cc03DraftSettings(): Pick<
  Campaign,
  'name' | 'steps' | 'priority' | 'timezone' | 'workDays' | 'referenceSequence'
> {
  return {
    name: cc03Name,
    steps: [],
    priority: true,
    timezone: 'America/New_York',
    workDays: [0, 1, 2, 3, 4, 5, 6],
    referenceSequence: {
      sender: 'Olivier Attia',
      priorityShare: 75,
      withdrawalDays: 30,
      sourceProspectCount: 680,
      senderLimits: { invitations: 40, profileVisits: 240, messages: 120 },
      routes: [
        { title: 'All prospects', stages: [{ title: 'Visit profile' }] },
        { title: 'Already connected', stages: messages('Wait 2 days', emailReminder) },
        {
          title: 'Not connected',
          stages: [
            {
              title: 'AI Review',
              detail:
                'Validated → send invitation. Rejected → end. The source requests manual review for uncertain matches.',
              copy: 'Proceed only if the LinkedIn profile is a current founder, owner, CEO, managing director, or senior leader responsible for commercial growth, marketing, business development, international expansion, or the US market at the company in the imported contact record. The profile name and company must be consistent with that record. Reject clearly mismatched profiles or people who have left the target company; send uncertain matches for manual review. Use only available profile and contact information. Do not infer email delivery, email replies, or US expansion announcements from the profile.',
            },
            {
              title: 'Send invitation',
              copy: "Hi, I emailed you about your company's US expansion and thought I'd connect here too. You'll find my message under Olivier Attia, olivier@gershonconsulting.com. BD32",
            },
            {
              title: 'Check whether invitation is accepted within 14 days',
              detail: 'Accepted → wait 2 hours. Unaccepted → end.',
            },
            ...messages('Wait 2 hours', thanksForConnecting),
          ],
        },
        {
          title: 'Invitation already pending',
          stages: [],
          outcome: 'End without another invitation or message.',
        },
      ],
    },
  };
}
