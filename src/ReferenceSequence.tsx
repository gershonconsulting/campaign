import { useState, type CSSProperties } from 'react';
import {
  Check,
  Clock,
  Eye,
  GitBranch,
  List,
  MessageSquare,
  ScanSearch,
  UserPlus,
} from 'lucide-react';
import type { ReferenceSequence } from './cc03';
import { Field, Panel } from './ui';

type Stage = ReferenceSequence['routes'][number]['stages'][number];
const blockIcons = {
  profile: Eye,
  wait: Clock,
  message: MessageSquare,
  condition: GitBranch,
  review: ScanSearch,
  invitation: UserPlus,
  outcome: Check,
};
type Node = {
  id: string;
  x: number;
  y: number;
  title: string;
  detail?: string;
  stage?: Stage;
  location?: [number, number];
  kind: keyof typeof blockIcons;
};
type Edge = { from: Node; to: Node; label?: string; tone?: 'positive' | 'stop' };

function makeFlow(sequence: ReferenceSequence) {
  const stageNode = (
    route: number,
    index: number,
    x: number,
    y: number,
    kind: Node['kind'],
  ): Node => {
    const stage = sequence.routes[route].stages[index];
    return {
      id: `${route}-${index}`,
      x,
      y,
      title: stage.title,
      stage,
      location: [route, index],
      kind,
    };
  };
  const exit = (id: string, x: number, y: number, title: string, detail: string): Node => ({
    id,
    x,
    y,
    title,
    detail,
    kind: 'outcome',
  });
  const root = stageNode(0, 0, 359, 22, 'profile');
  const followUpBlocks = ['wait', 'message', 'wait', 'message', 'wait', 'message'] as const;
  const isRadar = sequence.layout === 'radar-prospects';
  const connected = isRadar
    ? []
    : followUpBlocks.map((kind, i) => stageNode(1, i, 115, 144 + i * 96, kind));
  const review = isRadar ? null : stageNode(2, 0, 359, 144, 'review');
  const offset = isRadar ? 110 : 0;
  const invite = stageNode(2, isRadar ? 0 : 1, 359, 254 - offset, 'invitation');
  const acceptance = stageNode(2, isRadar ? 1 : 2, 359, 351 - offset, 'condition');
  const accepted = followUpBlocks.map((kind, i) =>
    stageNode(2, i + (isRadar ? 2 : 3), 359, 466 - offset + i * 96, kind),
  );
  const pending = exit(
    'pending',
    628,
    144,
    'Already pending',
    sequence.routes[3].outcome || 'End sequence.',
  );
  const rejected = exit('rejected', 628, 254, 'End sequence', 'AI review rejected the prospect.');
  const timedOut = exit(
    'timed-out',
    628,
    466 - offset,
    'End sequence',
    'The invitation was unaccepted at the 14-day cutoff.',
  );
  const connectedEnd = exit(
    'connected-end',
    115,
    isRadar ? 144 : 720,
    isRadar ? 'Already connected' : 'Sequence complete',
    sequence.routes[1].outcome || 'The existing connection route ends here.',
  );
  const acceptedEnd = exit(
    'accepted-end',
    359,
    1042 - offset,
    'Sequence complete',
    'The newly accepted connection route ends here.',
  );
  const chain = (nodes: Node[]): Edge[] => nodes.slice(1).map((to, i) => ({ from: nodes[i], to }));
  const nodes = [
    root,
    ...connected,
    connectedEnd,
    ...(review ? [review, rejected] : []),
    invite,
    acceptance,
    ...accepted,
    acceptedEnd,
    pending,
    timedOut,
  ];
  const edges: Edge[] = [
    { from: root, to: connected[0] || connectedEnd, label: 'Already connected', tone: 'positive' },
    { from: root, to: review || invite, label: 'Not connected' },
    { from: root, to: pending, label: 'Invitation already pending' },
    ...(review
      ? [
          { from: review, to: invite, label: 'Validated', tone: 'positive' as const },
          { from: review, to: rejected, label: 'Rejected', tone: 'stop' as const },
        ]
      : []),
    { from: invite, to: acceptance },
    { from: acceptance, to: accepted[0], label: 'Yes', tone: 'positive' },
    { from: acceptance, to: timedOut, label: 'No', tone: 'stop' },
    ...chain([...connected, connectedEnd]),
    ...chain([...accepted, acceptedEnd]),
  ];
  return { nodes, edges };
}

function Connector({ edge }: { edge: Edge }) {
  const { from, to, label, tone } = edge;
  const top = from.y + 67;
  const elbow = (top + to.y) / 2;
  const left = Math.min(from.x, to.x);
  const width = Math.abs(to.x - from.x);
  const labelX = width ? to.x + (from.x - to.x) * 0.27 : to.x;
  return (
    <div aria-hidden="true" className="reference-connector">
      <i style={{ left: from.x, top, height: elbow - top }} />
      <i style={{ left, top: elbow, width: width + 1 }} />
      <i style={{ left: to.x, top: elbow, height: to.y - elbow }} />
      {label && (
        <span className={tone || ''} style={{ left: labelX, top: elbow }}>
          {label}
        </span>
      )}
    </div>
  );
}

function StageButton({
  node,
  selected,
  onSelect,
  style,
}: {
  node: Node;
  selected: boolean;
  onSelect: () => void;
  style?: CSSProperties;
}) {
  const Icon = blockIcons[node.kind];
  return (
    <button
      type="button"
      aria-pressed={selected}
      className="reference-node"
      data-kind={node.kind}
      style={style}
      onClick={onSelect}
    >
      <Icon size={16} aria-hidden="true" />
      <span>{node.title}</span>
    </button>
  );
}

export default function ReferenceSequenceView({
  sequence,
  onChange,
}: {
  sequence: ReferenceSequence;
  onChange: (sequence: ReferenceSequence) => void;
}) {
  const [view, setView] = useState<'flow' | 'list'>('flow');
  const [selection, setSelection] = useState('0-0');
  const { nodes, edges } = makeFlow(sequence);
  const selected = nodes.find((node) => node.id === selection) || nodes[0];
  const outcomes = edges.filter((edge) => edge.from.id === selected.id && edge.label);
  function updateCopy(copy: string) {
    if (!selected.location) return;
    const [routeIndex, stageIndex] = selected.location;
    onChange({
      ...sequence,
      routes: sequence.routes.map((route, i) =>
        i === routeIndex
          ? {
              ...route,
              stages: route.stages.map((stage, j) =>
                j === stageIndex ? { ...stage, copy } : stage,
              ),
            }
          : route,
      ),
    });
  }
  return (
    <>
      <div className="section-toolbar reference-toolbar">
        <div>
          <h3>Campaign sequence</h3>
          <p>Draft only. Sending is disabled until campaign execution is verified.</p>
        </div>
        <div className="row" role="group" aria-label="Sequence view">
          <button
            type="button"
            className={`btn ${view === 'flow' ? 'primary' : ''}`}
            aria-pressed={view === 'flow'}
            onClick={() => setView('flow')}
          >
            <GitBranch size={15} /> Branching flow
          </button>
          <button
            type="button"
            className={`btn ${view === 'list' ? 'primary' : ''}`}
            aria-pressed={view === 'list'}
            onClick={() => setView('list')}
          >
            <List size={15} /> Step list
          </button>
        </div>
      </div>
      <div className="reference-layout">
        {view === 'flow' ? (
          <div className="reference-flow-scroll" tabIndex={0} aria-label="Campaign branching flow">
            <div className="reference-flow">
              {edges.map((edge) => (
                <Connector key={`${edge.from.id}-${edge.to.id}`} edge={edge} />
              ))}
              {nodes.map((node) => (
                <StageButton
                  key={node.id}
                  node={node}
                  selected={node.id === selected.id}
                  style={{ '--node-x': `${node.x}px`, '--node-y': `${node.y}px` } as CSSProperties}
                  onSelect={() => setSelection(node.id)}
                />
              ))}
            </div>
          </div>
        ) : (
          <div className="reference-list" aria-label="Campaign step list">
            {sequence.routes.map((route, i) => (
              <Panel key={route.title} title={route.title}>
                {route.outcome && <p>{route.outcome}</p>}
                {route.stages.length > 0 && (
                  <ol>
                    {nodes
                      .filter((node) => node.location?.[0] === i)
                      .map((node) => (
                        <li key={node.id}>
                          <StageButton
                            node={node}
                            selected={node.id === selected.id}
                            onSelect={() => setSelection(node.id)}
                          />
                          {node.stage?.detail && <p>{node.stage.detail}</p>}
                          {node.stage?.copy && <p className="reference-copy">{node.stage.copy}</p>}
                        </li>
                      ))}
                  </ol>
                )}
              </Panel>
            ))}
          </div>
        )}
        <aside className="reference-inspector" aria-label="Selected stage settings">
          <Panel title={selected.title}>
            {(selected.stage?.detail || selected.detail) && (
              <p>{selected.stage?.detail || selected.detail}</p>
            )}
            {outcomes.length > 0 && (
              <ul>
                {outcomes.map((edge) => (
                  <li key={edge.to.id}>
                    {edge.label} → {edge.to.title}
                  </li>
                ))}
              </ul>
            )}
            {selected.stage?.copy !== undefined && (
              <Field
                label={
                  selected.kind === 'review'
                    ? 'Review instructions'
                    : selected.kind === 'invitation'
                      ? 'Invitation note'
                      : 'Message copy'
                }
              >
                <textarea
                  rows={selected.kind === 'review' ? 10 : 8}
                  maxLength={selected.kind === 'invitation' ? 300 : undefined}
                  value={selected.stage.copy}
                  onChange={(event) => updateCopy(event.target.value)}
                />
              </Field>
            )}
            {selected.kind === 'invitation' && (
              <p>
                The source campaign withdraws pending invitations after {sequence.withdrawalDays}{' '}
                days.
              </p>
            )}
          </Panel>
        </aside>
      </div>
      <details className="reference-source">
        <summary>Source campaign settings</summary>
        <p>
          Sender at audit · {sequence.sender}
          {!sequence.layout && ' · 9 a.m.–6 p.m. Eastern · Every day · No scheduled dates'}
        </p>
        <p>
          {sequence.priorityShare && `Priority share about ${sequence.priorityShare}% · `}Pending
          invitation withdrawal after {sequence.withdrawalDays} days
        </p>
        {sequence.senderLimits && (
          <p>
            Daily sender limits were {sequence.senderLimits.invitations} requests,{' '}
            {sequence.senderLimits.profileVisits} visits, and {sequence.senderLimits.messages}{' '}
            messages.
          </p>
        )}
        <p>
          {sequence.audienceSource && `${sequence.audienceSource} · `}
          {sequence.sourceProspectCount} contacts in the source campaign at audit
        </p>
      </details>
    </>
  );
}
