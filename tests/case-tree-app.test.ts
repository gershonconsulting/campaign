import assert from 'node:assert/strict';
import test from 'node:test';
import { editableSteps, pathOf } from '../src/duplicate.ts';
import { newStep, splitSides, templateSteps, validateCampaign, type Step } from '../src/model.ts';
import { compileCampaign } from '../supabase/functions/_shared/launch.ts';
import { demoData as workspace } from './fixtures/workspace.ts';
import { confirmedKnowledge } from './fixtures/knowledge.ts';

const shape = (steps: Step[]) => steps.map((s) => `${s.side || 'all'}:${s.type}`);
const message = (body: string, side?: Step['side']) => ({ ...newStep('message'), body, side });

test('the standard sequence has both sides', () => {
  assert.deepEqual(shape(templateSteps('Invite + 2 follow-ups')), [
    'all:visit',
    'new:invite',
    'new:acceptance',
    'new:wait',
    'new:message',
    'new:wait',
    'new:message',
    'connected:message',
    'all:end',
  ]);
});

test('a message-only sequence becomes the Connected side; splitting twice changes nothing', () => {
  const once = splitSides([newStep('visit'), message('mine'), newStep('end')]);
  assert.deepEqual(shape(once), [
    'all:visit',
    'new:invite',
    'new:acceptance',
    'new:message',
    'connected:message',
    'all:end',
  ]);
  assert.equal(once[4].body, 'mine');
  assert.equal(splitSides(once), once);
});

const draft = (steps: Step[]) => {
  const d = workspace();
  const c = d.campaigns[0];
  Object.assign(c, { status: 'Draft', steps, startAt: '', endAt: '', startedAt: undefined });
  d.knowledge = { [c.clientId]: confirmedKnowledge() };
  const sender = d.senders.find((s) => s.id === c.senderId)!;
  Object.assign(sender, { status: 'Connected', providerId: 'acc_fake' });
  for (const e of d.enrollments) if (e.campaignId === c.id) e.state = 'queued';
  return { d, c };
};

test('the engine receives each side, with its own waits and texts', () => {
  const wait = (hours: number, side: Step['side']) => ({ ...newStep('wait'), hours, side });
  const { d, c } = draft([
    newStep('visit'),
    { ...newStep('invite'), side: 'new' },
    { ...newStep('acceptance'), hours: 14 * 24, side: 'new' },
    message('new one', 'new'),
    wait(72, 'new'), // trailing wait: must not leak into the other side
    message('known one', 'connected'),
    wait(120, 'connected'),
    message('known two', 'connected'),
    newStep('end'),
  ]);
  const out = compileCampaign(d, c.id);
  assert.deepEqual(
    out.steps.map((s) => [s.side, s.type, s.delay_days]),
    [
      [undefined, 'visit', 0],
      ['new', 'invite', 0],
      ['new', 'message', 0],
      ['connected', 'message', 0],
      ['connected', 'message', 5],
    ],
  );
  assert.equal(out.settings.accept_timeout_days, 14);
  assert.deepEqual(out.contacts[0].step_overrides, {
    '2': 'new one',
    '3': 'known one',
    '4': 'known two',
  });
});

test('a side that cannot work is refused before starting', () => {
  const problems = (steps: Step[]) => {
    const { d, c } = draft([...steps, newStep('end')]);
    return validateCampaign(c, d).join(' ');
  };
  assert.match(problems([message('a', 'new')]), /need an invitation/);
  assert.match(
    problems([{ ...newStep('invite'), side: 'connected' }, message('a', 'connected')]),
    /cannot be invited/,
  );
  assert.match(problems([message('a', 'connected'), message('b')]), /before the two sides/);
  assert.match(problems([message('a'), message('b', 'connected')]), /Only a profile visit/);
  assert.equal(problems([message('a', 'connected')]), '');
});

test('duplicating keeps both sides', () => {
  const { steps, notes } = editableSteps({
    source: 'campaign',
    accept_days: 14,
    personalised: 0,
    steps: [
      { side: 'connected', type: 'message', hours: 0, text: 'known' },
      { side: 'new', type: 'invite', hours: 0, text: '' },
      { side: 'new', type: 'message', hours: 24, text: 'new' },
    ],
  });
  assert.deepEqual(shape(steps), [
    'new:invite',
    'new:acceptance',
    'new:wait',
    'new:message',
    'connected:message',
    'all:end',
  ]);
  assert.deepEqual(notes, []);
  assert.equal(
    pathOf({ side: 'connected', type: 'message', hours: 0, text: '' }),
    'Already connected',
  );
});
