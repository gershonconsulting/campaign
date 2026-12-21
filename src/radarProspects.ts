import type { Campaign } from './model.ts';

export const radarProspectsName = '26 - Radar - Prospects';

const allowMessage = 'If it is a new conversation or if the last message is from you';
const messages = [
  `Hi {{firstName | there}}, thanks for connecting.
I’ve recently spoken with several firms like {{currentCompany | yours}} exploring the US market. Many are weighing costly market studies or hiring local salespeople before testing buyer interest.
In our experience, launching a focused, localized outbound campaign is one of the fastest ways to learn how US decision-makers respond to your offer.
Are you considering testing the waters this quarter, or are you still in the planning phase?
Let me know,

BD26`,
  `Hi {{firstName | there}}
Just following up. I know that when you're planning a US launch, you're flooded with options and generic "market entry" frameworks.
If you’re currently doing your due diligence and comparing approaches, it might be worth a quick, no-strings chat. We focus heavily on speed-to-market and localized sales execution rather than just high-level strategy.
Let me know if you’re open to exchanging a few ideas next week. If the timing isn't right, no worries at all.
Speak soon,

BD26`,
  `Hi {{firstName | there}},
Just following up.
If you are currently evaluating partners to help you break into the US, you’re probably seeing a lot of high-level advisory offers.
We do things a bit differently, we focus strictly on building your active pipeline and getting you into meetings with US buyers from day one.
If you're open to a second opinion on how to structure a US outbound campaign that actually converts, let me know. Happy to share a few insights, no strings attached.

Olivier
BD26`,
];

export function radarProspectsDraftSettings(): Pick<Campaign, 'steps' | 'referenceSequence'> {
  return {
    steps: [],
    referenceSequence: {
      layout: 'radar-prospects',
      audienceSource: 'LinkedIn Sales Navigator saved list',
      sender: 'Olivier Attia',
      withdrawalDays: 30,
      sourceProspectCount: 5391,
      routes: [
        { title: 'All prospects', stages: [{ title: 'Visit profile' }] },
        {
          title: 'Already connected',
          stages: [],
          outcome: 'End without an invitation or a message.',
        },
        {
          title: 'Not connected',
          stages: [
            { title: 'Send invitation', detail: 'No invitation note is configured.', copy: '' },
            {
              title: 'Check whether invitation is accepted within 14 days',
              detail: 'Accepted → wait 2 hours. Unaccepted → end.',
            },
            ...messages.flatMap((copy, i) => [
              { title: i === 0 ? 'Wait 2 hours' : 'Wait 1 day' },
              { title: `Send LinkedIn message ${i + 1}`, detail: allowMessage, copy },
            ]),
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
