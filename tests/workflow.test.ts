import test from 'node:test';
import assert from 'node:assert/strict';
import {
  previewWorkflow,
  templateWorkflow,
  validateWorkflow,
  workflowTemplates,
  type Workflow,
} from '../src/workflow.ts';

test('all reference derivatives have reachable, acyclic branches ending explicitly', () => {
  for (const t of workflowTemplates) {
    assert.deepEqual(validateWorkflow(templateWorkflow(t.id)!), [], t.id);
  }
});

test('already connected path and accepted invite converge onto same node', () => {
  const w = templateWorkflow('shared')!;
  const direct = previewWorkflow(w, { connected: true });
  const accepted = previewWorkflow(w, { connected: false, accepted: true });
  assert.equal(direct.status, 'complete');
  assert.equal(accepted.status, 'complete');
  assert.ok(!direct.trace.some((t) => t.nodeId === 'invite'));
  assert.ok(accepted.trace.some((t) => t.nodeId === 'invite' && t.result === 'Simulated only'));
  assert.equal(direct.trace.find((t) => t.nodeId === 'message')?.at, 0);
  assert.equal(accepted.trace.find((t) => t.nodeId === 'message')?.at, 2);
});

test('unknown acceptance waits for input; explicit no acceptance leads to a 21-day manual outcome', () => {
  const w = templateWorkflow('shared')!;
  const unknown = previewWorkflow(w, { connected: false });
  assert.equal(unknown.status, 'needs-input');
  assert.equal(unknown.trace.at(-1)?.nodeId, 'accepted');
  const expired = previewWorkflow(w, { connected: false, accepted: false });
  assert.equal(expired.status, 'complete');
  assert.deepEqual(
    expired.trace.filter((t) => t.nodeId === 'fallback').map((t) => t.at),
    [504],
  );
  assert.ok(!expired.trace.some((t) => t.nodeId === 'message'));
});

test('qualification failure does not simulate invitation or message', () => {
  const r = previewWorkflow(templateWorkflow('demo')!, { qualified: false });
  assert.equal(r.status, 'complete');
  assert.equal(r.trace.at(-1)?.nodeId, 'filtered');
  assert.ok(!r.trace.some((t) => ['invite', 'first', 'second', 'third'].includes(t.nodeId)));
});

test('a reply during the delay stops remaining simulated outreach', () => {
  const r = previewWorkflow(templateWorkflow('demo')!, {
    qualified: true,
    connected: false,
    accepted: true,
    replyAfterHours: 14,
  });
  assert.equal(r.status, 'stopped');
  assert.equal(r.trace.at(-1)?.at, 14);
  assert.equal(r.trace.at(-1)?.label, 'Reply received during delay');
  assert.ok(!r.trace.some((t) => t.nodeId === 'second' || t.nodeId === 'third'));
});

test('booked meeting, duplicate campaign, and another account reply stop outreach', () => {
  const w = templateWorkflow('shared')!;
  for (const fact of ['meeting', 'otherCampaign', 'accountReply'] as const) {
    const r = previewWorkflow(w, { connected: true, [fact]: true });
    assert.equal(r.status, 'stopped');
    assert.equal(r.trace.length, 1);
    assert.ok(!r.trace.some((t) => t.result === 'Simulated only'));
  }
});

test('AND/OR does not equate missing facts with false', () => {
  const w: Workflow = {
    version: 1,
    entry: 'entry',
    nodes: [
      {
        id: 'entry',
        kind: 'condition',
        mode: 'all',
        rules: [
          { fact: 'connected', expected: true },
          { fact: 'hasEmail', expected: true },
        ],
        yes: 'eligible',
        no: 'stop',
        waitHours: 0,
      },
      { id: 'eligible', kind: 'end', reason: 'Eligible' },
      { id: 'stop', kind: 'end', reason: 'Not eligible' },
    ],
  };
  assert.equal(previewWorkflow(w, { connected: true }).status, 'needs-input');
  assert.equal(previewWorkflow(w, { connected: false }).trace.at(-1)?.nodeId, 'stop');
  const first = w.nodes[0];
  if (first.kind !== 'condition') throw new Error('Fixture is not a condition');
  first.mode = 'any';
  assert.equal(previewWorkflow(w, { connected: true }).trace.at(-1)?.nodeId, 'eligible');
  assert.equal(previewWorkflow(w, { connected: false }).status, 'needs-input');
});

test('cyclic, dangling, unreachable, and malformed inputs cannot be simulated', () => {
  const w = templateWorkflow('shared')!;
  const first = w.nodes[0];
  if (first.kind !== 'action') throw new Error('Fixture is not an action');
  first.next = 'entry';
  assert.match(validateWorkflow(w).join(' '), /loops.*reachable/);
  first.next = 'not-there';
  assert.match(validateWorkflow(w).join(' '), /existing destination/);
  assert.equal(previewWorkflow(w, {}).status, 'invalid');
  const malformed = templateWorkflow('shared')!;
  const condition = malformed.nodes.find((n) => n.kind === 'condition')!;
  Object.assign(condition, { rules: 'not a rules array' });
  assert.equal(previewWorkflow(malformed, {}).status, 'invalid');
});

test('loading and editing independent template drafts never changes the library', () => {
  const a = templateWorkflow('shared')!,
    b = templateWorkflow('shared')!;
  a.nodes.splice(0, 1);
  assert.equal(validateWorkflow(a).length > 0, true);
  assert.deepEqual(validateWorkflow(b), []);
  assert.deepEqual(templateWorkflow('shared'), b);
});
