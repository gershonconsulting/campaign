import assert from 'node:assert/strict';
import test from 'node:test';
import { appVariables, delay, draftFrom, editableSteps } from '../src/duplicate.ts';
import { validateCampaign } from '../src/model.ts';
import { compileCampaign } from '../supabase/functions/_shared/launch.ts';
import { emptyWorkspace } from '../src/workspace.ts';

const workspace = () => ({
  ...emptyWorkspace(),
  clients: [{ id: 'main', name: 'Client', key: 'CL' }],
  senders: [
    {
      id: 's1',
      clientId: 'main',
      name: 'Fake Sender',
      initials: 'FS',
      status: 'Connected' as const,
      accountType: 'Classic',
      timezone: 'America/New_York',
      limits: { invite: 10, message: 20 },
      providerId: 'acc_fake',
    },
  ],
});

test('variables and delays are readable', () => {
  assert.equal(
    appVariables(
      'Hi {{first_name|there}} {{lastName | }} at {{currentCompany | yours}}, {{Country}}',
    ),
    'Hi {{firstName | there}} {{lastName}} at {{currentCompany | yours}}, {{country}}',
  );
  assert.deepEqual([0, 1, 2, 24, 72].map(delay), [
    'right away',
    'after 1 hour',
    'after 2 hours',
    'after 1 day',
    'after 3 days',
  ]);
});

test('a duplicated engine campaign can be sent with the same sequence', () => {
  const { steps, notes } = editableSteps({
    source: 'campaign',
    accept_days: 21,
    personalised: 0,
    steps: [
      { type: 'invite', hours: 0, text: '' },
      { type: 'message', hours: 24, text: 'Hi {{first_name|there}}' },
    ],
  });
  assert.deepEqual(
    steps.map((s) => s.type),
    ['invite', 'acceptance', 'wait', 'message', 'end'],
  );
  assert.deepEqual(notes, []);
  const data = workspace();
  const copy = draftFrom(data, ' New one ', steps);
  assert.deepEqual([copy.name, copy.status, copy.senderId], ['New one', 'Draft', 's1']);
  const full = {
    ...data,
    campaigns: [copy],
    people: [
      {
        id: 'p',
        firstName: 'Ana',
        lastName: '',
        company: '',
        title: '',
        linkedinUrl: 'https://www.linkedin.com/in/fake',
      } as any,
    ],
    enrollments: [
      {
        id: 'e',
        campaignId: copy.id,
        personId: 'p',
        state: 'queued',
        step: 0,
        nextAt: '',
        skipReason: '',
      },
    ],
  };
  assert.deepEqual(validateCampaign(copy, full), []);
  const live = compileCampaign(full, copy.id);
  assert.deepEqual(
    live.steps.map((s) => [s.type, s.delay_days]),
    [
      ['invite', 0],
      ['message', 1],
    ],
  );
  assert.equal(live.contacts[0].step_overrides[1], 'Hi Ana');
  assert.equal(live.settings.accept_timeout_days, 21);
});

test('what cannot be copied is said', () => {
  const { steps, notes } = editableSteps({
    source: 'botdog',
    accept_days: null,
    personalised: 2,
    steps: [
      { type: 'other', hours: 0, text: '', label: 'AI review' },
      { type: 'inmail', hours: 0, text: 'x', subject: 'Hello' },
      { type: 'message', hours: 0, text: 'y', path: 'Already connected' },
    ],
  });
  assert.deepEqual(
    steps.map((s) => [s.type, s.subject]),
    [
      ['inmail', 'Hello'],
      ['end', undefined],
    ],
  );
  const all = notes.join(' ');
  for (const x of ['AI review', 'Already connected', '2 people', 'InMails', 'at least one message'])
    assert.ok(all.includes(x), x);
});

test('a copy of a started campaign is a clean draft', () => {
  const data = workspace();
  const first = draftFrom(
    data,
    'One',
    editableSteps({
      source: 'campaign',
      accept_days: 21,
      personalised: 0,
      steps: [{ type: 'message', hours: 0, text: 'a' }],
    }).steps,
  );
  const started = {
    ...first,
    status: 'Running' as const,
    startedAt: 'x',
    startAt: 'y',
    endAt: 'z',
    dailyCap: 7,
    autoFeed: true,
    prospectLists: [{}] as any,
  };
  const copy = draftFrom(data, 'Two', started.steps, started);
  assert.deepEqual(
    [
      copy.status,
      copy.startedAt,
      copy.startAt,
      copy.endAt,
      copy.dailyCap,
      copy.autoFeed,
      copy.prospectLists,
    ],
    ['Draft', undefined, '', '', 7, false, undefined],
  );
  assert.notEqual(copy.id, started.id);
  assert.notEqual(copy.steps[0].id, started.steps[0].id);
});
