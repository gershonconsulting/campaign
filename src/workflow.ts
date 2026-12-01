/**
 * Draft-only workflow design and deterministic scenario preview.
 * This module has no provider, network, workspace or execution dependencies.
 */
export const conditions = {
  connected: 'Already connected',
  accepted: 'Invitation accepted within window',
  qualified: 'Matches targeting rules',
  replied: 'Reply received',
  positiveReply: 'Positive reply',
  negativeReply: 'Negative reply',
  outOfOffice: 'Out-of-office reply',
  bounced: 'Email bounced',
  hasEmail: 'Email available',
  meeting: 'Meeting scheduled',
  otherCampaign: 'Another campaign active',
  accountReply: 'Another contact at company replied',
} as const;
export type Fact = keyof typeof conditions;
export type Scenario = Partial<Record<Fact, boolean>> & { replyAfterHours?: number };
export const actions = {
  visit: 'Visit profile',
  follow: 'Follow profile',
  invite: 'Send invitation',
  message: 'Send LinkedIn message',
  inmail: 'Send InMail',
  email: 'Send email',
  react: 'React to a post',
  comment: 'Comment on a post',
  task: 'Create manual task',
  opportunity: 'Update CRM opportunity',
  notification: 'Send internal notification',
} as const;
export type Action = keyof typeof actions;
export type Rule = { fact: Fact; expected: boolean };
export type WorkflowNode =
  | { id: string; kind: 'action'; action: Action; note: string; next: string }
  | {
      id: string;
      kind: 'condition';
      mode: 'all' | 'any';
      rules: Rule[];
      yes: string;
      no: string;
      waitHours: number;
    }
  | { id: string; kind: 'delay'; hours: number; next: string }
  | { id: string; kind: 'end'; reason: string };
export type Workflow = { version: 1; entry: string; nodes: WorkflowNode[] };
export const MAX_NODES = 80;
const factKeys = Object.keys(conditions);
const actionKeys = Object.keys(actions);
export function workflowTargets(node: WorkflowNode): string[] {
  if (node.kind === 'condition') return [node.yes, node.no];
  if (node.kind === 'action' || node.kind === 'delay') return [node.next];
  return [];
}
export function nodeLabel(node: WorkflowNode): string {
  if (node.kind === 'action') return actions[node.action];
  if (node.kind === 'condition')
    return node.rules
      .map((r) => (r.expected ? '' : 'Not: ') + conditions[r.fact])
      .join(node.mode === 'all' ? ' AND ' : ' OR ');
  if (node.kind === 'delay') return `Wait ${node.hours} h`;
  return node.reason || 'End sequence';
}
export function validateWorkflow(workflow: Workflow): string[] {
  const errors = new Set<string>();
  if (
    workflow?.version !== 1 ||
    !Array.isArray(workflow.nodes) ||
    !workflow.nodes.length ||
    workflow.nodes.length > MAX_NODES
  )
    return [`A workflow needs 1 to ${MAX_NODES} nodes.`];
  const nodes = new Map<string, WorkflowNode>();
  for (const [i, n] of workflow.nodes.entries()) {
    const slot = `Node ${i + 1}`;
    if (!n || typeof n.id !== 'string' || !n.id || nodes.has(n.id)) {
      errors.add(`${slot} must have a unique ID.`);
      continue;
    }
    nodes.set(n.id, n);
    if (n.kind === 'condition') {
      if (
        !['all', 'any'].includes(n.mode) ||
        !Array.isArray(n.rules) ||
        !n.rules.length ||
        n.rules.length > factKeys.length ||
        n.rules.some((r) => !r || !factKeys.includes(r.fact) || typeof r.expected !== 'boolean')
      )
        errors.add(`${slot} needs valid condition rules.`);
      if (!Number.isInteger(n.waitHours) || n.waitHours < 0 || n.waitHours > 1440)
        errors.add(`${slot} has an invalid decision window (0–1440 h).`);
    } else if (n.kind === 'delay') {
      if (!Number.isInteger(n.hours) || n.hours < 1 || n.hours > 1440)
        errors.add(`${slot} has an invalid delay (1–1440 h).`);
    } else if (n.kind === 'action') {
      if (!actionKeys.includes(n.action) || typeof n.note !== 'string' || n.note.length > 4000)
        errors.add(`${slot} has an invalid action or note.`);
    } else if (n.kind !== 'end' || typeof n.reason !== 'string' || n.reason.length > 200)
      errors.add(`${slot} has an invalid type or outcome.`);
  }
  if (!nodes.has(workflow.entry)) errors.add('Select an existing entry node.');
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const traverse = (id: string) => {
    if (visiting.has(id)) {
      errors.add('A branch loops back on itself. Use a forward path to an End node.');
      return;
    }
    if (visited.has(id)) return;
    const n = nodes.get(id);
    if (!n) return;
    visiting.add(id);
    for (const target of workflowTargets(n)) {
      if (!nodes.has(target))
        errors.add('Every action, delay, and Yes/No branch needs an existing destination.');
      else traverse(target);
    }
    visiting.delete(id);
    visited.add(id);
  };
  traverse(workflow.entry);
  if (visited.size !== nodes.size) errors.add('Every node must be reachable from the entry.');
  return [...errors];
}

function ruleResult(rule: Rule, scenario: Scenario): boolean | undefined {
  const value = scenario[rule.fact];
  return value === undefined ? undefined : value === rule.expected;
}

export type Trace = { at: number; nodeId: string; label: string; result: string };
export function previewWorkflow(
  workflow: Workflow,
  scenario: Scenario,
): {
  trace: Trace[];
  status: 'invalid' | 'complete' | 'stopped' | 'needs-input';
  errors: string[];
} {
  const errors = validateWorkflow(workflow);
  const trace: Trace[] = [];
  if (
    scenario.replyAfterHours !== undefined &&
    (!Number.isFinite(scenario.replyAfterHours) || scenario.replyAfterHours < 0)
  )
    errors.push('Reply time must be a non-negative number of hours.');
  if (errors.length) return { trace, status: 'invalid', errors };
  const nodes = new Map(workflow.nodes.map((n) => [n.id, n]));
  let id = workflow.entry;
  let at = 0;
  const stop = (n: WorkflowNode, stopAt: number, label: string, result: string) => {
    trace.push({ at: stopAt, nodeId: n.id, label, result });
    return { trace, status: 'stopped' as const, errors };
  };
  for (let i = 0; i < workflow.nodes.length; i++) {
    const n = nodes.get(id)!;
    if (scenario.meeting) return stop(n, at, 'Meeting scheduled', 'No outreach');
    const replyAt =
      scenario.replyAfterHours ??
      (scenario.replied || scenario.positiveReply || scenario.negativeReply || scenario.outOfOffice
        ? 0
        : Infinity);
    const responseRouted = trace.some((t) => t.result === 'Reply: Yes');
    const replyOccurred = replyAt <= at;
    if (n.kind === 'end') {
      trace.push({ at, nodeId: id, label: nodeLabel(n), result: 'End' });
      return { trace, status: 'complete', errors };
    }
    if (n.kind === 'action') {
      const internal = ['task', 'opportunity', 'notification'].includes(n.action);
      if ((!internal && replyOccurred) || (!responseRouted && replyOccurred))
        return stop(n, at, 'Reply received', 'No further outreach');
      if (!internal && (scenario.otherCampaign || scenario.accountReply))
        return stop(n, at, 'Account outreach already active', 'Manual review');
      trace.push({ at, nodeId: id, label: nodeLabel(n), result: 'Simulated only' });
      id = n.next;
      continue;
    }
    if (n.kind === 'delay') {
      if (replyAt <= at + n.hours && !responseRouted)
        return stop(n, Math.max(at, replyAt), 'Reply received during delay', 'No further outreach');
      trace.push({ at, nodeId: id, label: nodeLabel(n), result: `Next at +${at + n.hours} h` });
      at += n.hours;
      id = n.next;
      continue;
    }
    const snapshot = { ...scenario };
    // A timed reply exists only once the simulated clock reaches it.
    if (replyAt !== Infinity) snapshot.replied = replyAt <= at + n.waitHours;
    const result = n.rules.map((r) => ruleResult(r, snapshot));
    const value =
      n.mode === 'all'
        ? result.includes(false)
          ? false
          : result.includes(undefined)
            ? undefined
            : true
        : result.includes(true)
          ? true
          : result.includes(undefined)
            ? undefined
            : false;
    if (value === undefined) {
      trace.push({
        at,
        nodeId: id,
        label: nodeLabel(n),
        result: 'Set the missing scenario facts to continue',
      });
      return { trace, status: 'needs-input', errors };
    }
    if (!value && n.waitHours && replyAt <= at + n.waitHours && !responseRouted)
      return stop(
        n,
        Math.max(at, replyAt),
        'Reply received during decision window',
        'No further outreach',
      );
    // The window is a timeout. No path advances on an unknown acceptance.
    // A positive fixture is treated as available at the current node.
    if (!value) at += n.waitHours;
    const isReply =
      value && n.rules.some((r) => r.fact === 'replied' && r.expected) && snapshot.replied;
    if (isReply && replyAt !== Infinity) at = Math.max(at, replyAt);
    trace.push({
      at,
      nodeId: id,
      label: nodeLabel(n),
      result: isReply ? 'Reply: Yes' : value ? 'Yes' : 'No',
    });
    id = value ? n.yes : n.no;
  }
  return { trace, status: 'invalid', errors: ['Workflow could not reach an end.'] };
}

const end = (id: string, reason: string): WorkflowNode => ({ id, kind: 'end', reason });
const act = (id: string, action: Action, next: string): WorkflowNode => ({
  id,
  kind: 'action',
  action,
  next,
  note: '',
});
const gate = (id: string, fact: Fact, yes: string, no: string, waitHours = 0): WorkflowNode => ({
  id,
  kind: 'condition',
  mode: 'all',
  rules: [{ fact, expected: true }],
  yes,
  no,
  waitHours,
});
const wait = (id: string, hours: number, next: string): WorkflowNode => ({
  id,
  kind: 'delay',
  hours,
  next,
});
export const workflowTemplates = [
  {
    id: 'demo',
    label: 'Qualified demo follow-up',
    description:
      'Botdog B03 derivative: qualification, connection branch, 3 messages. No AI review.',
    nodes: [
      act('entry', 'visit', 'qualified'),
      gate('qualified', 'qualified', 'connected', 'filtered'),
      gate('connected', 'connected', 'first', 'invite'),
      act('invite', 'invite', 'accepted'),
      gate('accepted', 'accepted', 'settle', 'expired', 504),
      wait('settle', 2, 'first'),
      act('first', 'message', 'wait1'),
      wait('wait1', 24, 'second'),
      act('second', 'message', 'wait2'),
      wait('wait2', 48, 'third'),
      act('third', 'message', 'done'),
      end('done', 'Follow-up complete'),
      end('filtered', 'Outside targeting criteria'),
      end('expired', 'Acceptance timed out; do not withdraw'),
    ],
  },
  {
    id: 'shared',
    label: 'Existing and new connections',
    description:
      'Botdog B08 derivative: separate connection paths share one message. No reactions/comments.',
    nodes: [
      act('entry', 'visit', 'connected'),
      gate('connected', 'connected', 'message', 'invite'),
      act('invite', 'invite', 'accepted'),
      gate('accepted', 'accepted', 'settle', 'fallback', 504),
      wait('settle', 2, 'message'),
      act('message', 'message', 'done'),
      act('fallback', 'task', 'done'),
      end('done', 'End without further outreach'),
    ],
  },
  {
    id: 'review',
    label: 'Qualification only',
    description:
      'Botdog B10 derivative: record a review task instead of automated AI qualification. No invitation or message.',
    nodes: [
      act('entry', 'visit', 'qualified'),
      gate('qualified', 'qualified', 'review', 'filtered'),
      act('review', 'task', 'done'),
      end('done', 'Ready for manual review'),
      end('filtered', 'Outside targeting criteria'),
    ],
  },
] satisfies { id: string; label: string; description: string; nodes: WorkflowNode[] }[];
export function templateWorkflow(id: string): Workflow | undefined {
  const template = workflowTemplates.find((t) => t.id === id);
  return template
    ? { version: 1, entry: 'entry', nodes: structuredClone(template.nodes) }
    : undefined;
}
