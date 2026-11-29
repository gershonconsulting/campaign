import { useState } from 'react';
import { Button, Field, Panel, Select } from './ui';
import {
  actions,
  conditions,
  MAX_NODES,
  nodeLabel,
  previewWorkflow,
  templateWorkflow,
  validateWorkflow,
  workflowTemplates,
  type Action,
  type Fact,
  type Scenario,
  type Workflow,
  type WorkflowNode,
} from './workflow';

export default function ConditionalWorkflow({
  workflow,
  onChange,
  locked,
}: {
  workflow?: Workflow;
  onChange: (workflow: Workflow | undefined) => void;
  locked: boolean;
}) {
  const [template, setTemplate] = useState('shared');
  const [selected, setSelected] = useState<string>();
  const [kind, setKind] = useState<WorkflowNode['kind']>('condition');
  const [scenario, setScenario] = useState<Scenario>({});
  const [hasPreview, setHasPreview] = useState(false);

  const nodes = workflow?.nodes ?? [];
  const selectedNode = nodes.find((n) => n.id === selected) ?? nodes[0];
  const options = nodes.map((n, i) => ({
    value: n.id,
    label: `${i + 1}. ${nodeLabel(n).slice(0, 84)}`,
  }));
  const updateNode = (n: WorkflowNode) => {
    if (!locked && workflow)
      onChange({ ...workflow, nodes: nodes.map((x) => (x.id === n.id ? n : x)) });
  };
  const updateScenario = (fact: Fact, value: string) => {
    setHasPreview(false);
    setScenario({ ...scenario, [fact]: value === '' ? undefined : value === 'true' });
  };
  const destination = (label: string, value: string, change: (value: string) => void) => (
    <Field label={label}>
      <Select
        label={label}
        value={value}
        onChange={change}
        options={[
          { value: '', label: 'Choose destination' },
          ...options.filter((o) => o.value !== selectedNode?.id),
        ]}
      />
    </Field>
  );
  const usedFacts = [
    ...new Set(nodes.flatMap((n) => (n.kind === 'condition' ? n.rules.map((r) => r.fact) : []))),
  ];
  const errors = workflow ? validateWorkflow(workflow) : [];
  const preview = workflow && hasPreview ? previewWorkflow(workflow, scenario) : undefined;

  return (
    <>
      <Panel title="Conditional workflow · preview only">
        <div className="workflow-form">
          <p>
            Build and simulate a graph with Yes/No branches. This draft cannot start sending;
            simulated actions do not contact anyone or change the CRM.
          </p>
          {!workflow && !locked && (
            <>
              <Field label="Start from a template">
                <Select
                  label="Start from a template"
                  value={template}
                  onChange={setTemplate}
                  options={workflowTemplates.map((t) => ({ value: t.id, label: t.label }))}
                />
              </Field>
              <p className="muted">
                {workflowTemplates.find((t) => t.id === template)?.description}
              </p>
              <div className="row">
                <Button
                  primary
                  onClick={() => {
                    onChange(templateWorkflow(template));
                    setSelected(undefined);
                    setHasPreview(false);
                  }}
                >
                  Create workflow draft
                </Button>
                <Button
                  onClick={() => {
                    const id = crypto.randomUUID();
                    onChange({
                      version: 1,
                      entry: id,
                      nodes: [{ id, kind: 'end', reason: 'End sequence' }],
                    });
                    setSelected(id);
                    setHasPreview(false);
                  }}
                >
                  Start blank
                </Button>
              </div>
            </>
          )}
          {!workflow && locked && <p>Only unstarted drafts can create a conditional workflow.</p>}
          {workflow && !locked && (
            <Button
              onClick={() => {
                if (
                  window.confirm('Remove this conditional draft and keep the original sequence?')
                ) {
                  onChange(undefined);
                  setHasPreview(false);
                }
              }}
            >
              Remove conditional draft
            </Button>
          )}
        </div>
      </Panel>
      {workflow && (
        <>
          <div className="workflow-grid">
            <Panel title="Nodes and paths">
              <div className="workflow-form">
                {!locked && (
                  <>
                    <Field label="Entry node">
                      <Select
                        label="Entry node"
                        value={workflow.entry}
                        onChange={(entry) => onChange({ ...workflow, entry })}
                        options={[{ value: '', label: 'Choose entry' }, ...options]}
                      />
                    </Field>
                    <div className="row">
                      <Select
                        label="New node type"
                        value={kind}
                        onChange={(v) => setKind(v as WorkflowNode['kind'])}
                        options={[
                          { value: 'condition', label: 'Condition' },
                          { value: 'action', label: 'Action' },
                          { value: 'delay', label: 'Delay' },
                          { value: 'end', label: 'End' },
                        ]}
                      />
                      <Button
                        disabled={nodes.length >= MAX_NODES}
                        onClick={() => {
                          const id = crypto.randomUUID();
                          const n: WorkflowNode =
                            kind === 'condition'
                              ? {
                                  id,
                                  kind,
                                  mode: 'all',
                                  rules: [{ fact: 'connected', expected: true }],
                                  yes: '',
                                  no: '',
                                  waitHours: 0,
                                }
                              : kind === 'action'
                                ? { id, kind, action: 'task', note: '', next: '' }
                                : kind === 'delay'
                                  ? { id, kind, hours: 24, next: '' }
                                  : { id, kind, reason: 'End sequence' };
                          onChange({ ...workflow, nodes: [...nodes, n] });
                          setSelected(id);
                          setHasPreview(false);
                        }}
                      >
                        Add node
                      </Button>
                    </div>
                  </>
                )}
                <ol className="workflow-nodes">
                  {nodes.map((n) => (
                    <li key={n.id}>
                      <button
                        type="button"
                        className={selectedNode?.id === n.id ? 'selected' : ''}
                        onClick={() => setSelected(n.id)}
                      >
                        <strong>
                          {n.id === workflow.entry ? 'Entry · ' : ''}
                          {nodeLabel(n)}
                        </strong>
                        {n.kind === 'condition' && (
                          <span>
                            Yes → {options.find((o) => o.value === n.yes)?.label || 'not set'}
                            <br />
                            No → {options.find((o) => o.value === n.no)?.label || 'not set'}
                          </span>
                        )}
                        {(n.kind === 'action' || n.kind === 'delay') && (
                          <span>
                            Next → {options.find((o) => o.value === n.next)?.label || 'not set'}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            </Panel>
            <Panel title="Edit selected node">
              {!selectedNode || locked ? (
                <p className="muted">This workflow is read-only.</p>
              ) : (
                <div className="workflow-form">
                  <strong>{nodeLabel(selectedNode)}</strong>
                  {selectedNode.kind === 'condition' &&
                    (() => {
                      const n = selectedNode;
                      return (
                        <>
                          <Field label="Combine rules">
                            <Select
                              label="Combine rules"
                              value={n.mode}
                              onChange={(v) => updateNode({ ...n, mode: v as 'all' | 'any' })}
                              options={[
                                { value: 'all', label: 'AND · all rules' },
                                { value: 'any', label: 'OR · any rule' },
                              ]}
                            />
                          </Field>
                          {n.rules.map((rule, i) => (
                            <fieldset className="workflow-rule" key={i}>
                              <legend>Rule {i + 1}</legend>
                              <Select
                                label="Condition"
                                value={rule.fact}
                                onChange={(v) =>
                                  updateNode({
                                    ...n,
                                    rules: n.rules.map((r, j) =>
                                      i === j ? { ...r, fact: v as Fact } : r,
                                    ),
                                  })
                                }
                                options={Object.entries(conditions).map(([value, label]) => ({
                                  value,
                                  label,
                                }))}
                              />
                              <Select
                                label="Match if"
                                value={String(rule.expected)}
                                onChange={(v) =>
                                  updateNode({
                                    ...n,
                                    rules: n.rules.map((r, j) =>
                                      i === j ? { ...r, expected: v === 'true' } : r,
                                    ),
                                  })
                                }
                                options={[
                                  { value: 'true', label: 'True' },
                                  { value: 'false', label: 'False' },
                                ]}
                              />
                              <Button
                                disabled={n.rules.length === 1}
                                onClick={() =>
                                  updateNode({ ...n, rules: n.rules.filter((_, j) => i !== j) })
                                }
                              >
                                Remove rule
                              </Button>
                            </fieldset>
                          ))}
                          <Button
                            disabled={n.rules.length >= Object.keys(conditions).length}
                            onClick={() =>
                              updateNode({
                                ...n,
                                rules: [...n.rules, { fact: 'accepted', expected: true }],
                              })
                            }
                          >
                            Add rule
                          </Button>
                          <Field
                            label="No-branch wait (hours)"
                            hint="For example, 504 hours is the v1 21-day acceptance timeout."
                          >
                            <input
                              type="number"
                              min={0}
                              max={1440}
                              value={n.waitHours}
                              onChange={(e) =>
                                updateNode({ ...n, waitHours: Number(e.target.value) })
                              }
                            />
                          </Field>
                          {destination('Yes →', n.yes, (yes) => updateNode({ ...n, yes }))}
                          {destination('No →', n.no, (no) => updateNode({ ...n, no }))}
                        </>
                      );
                    })()}
                  {selectedNode.kind === 'action' &&
                    (() => {
                      const n = selectedNode;
                      return (
                        <>
                          <Field label="Action">
                            <Select
                              label="Action"
                              value={n.action}
                              onChange={(v) => updateNode({ ...n, action: v as Action })}
                              options={Object.entries(actions).map(([value, label]) => ({
                                value,
                                label,
                              }))}
                            />
                          </Field>
                          <Field label="Draft copy or internal action notes">
                            <textarea
                              maxLength={4000}
                              value={n.note}
                              rows={5}
                              onChange={(e) => updateNode({ ...n, note: e.target.value })}
                            />
                          </Field>
                          {destination('Next →', n.next, (next) => updateNode({ ...n, next }))}
                        </>
                      );
                    })()}
                  {selectedNode.kind === 'delay' &&
                    (() => {
                      const n = selectedNode;
                      return (
                        <>
                          <Field label="Delay (hours)">
                            <input
                              type="number"
                              min={1}
                              max={1440}
                              value={n.hours}
                              onChange={(e) => updateNode({ ...n, hours: Number(e.target.value) })}
                            />
                          </Field>
                          {destination('Next →', n.next, (next) => updateNode({ ...n, next }))}
                        </>
                      );
                    })()}
                  {selectedNode.kind === 'end' && (
                    <Field label="Outcome">
                      <input
                        maxLength={200}
                        value={selectedNode.reason}
                        onChange={(e) => updateNode({ ...selectedNode, reason: e.target.value })}
                      />
                    </Field>
                  )}
                  <Button
                    disabled={nodes.length <= 1}
                    onClick={() => {
                      const removed = selectedNode.id;
                      onChange({
                        ...workflow,
                        entry: workflow.entry === removed ? '' : workflow.entry,
                        nodes: nodes
                          .filter((n) => n.id !== removed)
                          .map((n) =>
                            n.kind === 'condition'
                              ? {
                                  ...n,
                                  yes: n.yes === removed ? '' : n.yes,
                                  no: n.no === removed ? '' : n.no,
                                }
                              : n.kind === 'action' || n.kind === 'delay'
                                ? { ...n, next: n.next === removed ? '' : n.next }
                                : n,
                          ),
                      });
                      setSelected(undefined);
                      setHasPreview(false);
                    }}
                  >
                    Remove node
                  </Button>
                </div>
              )}
            </Panel>
          </div>
          <Panel title="Simulate with a fictional prospect">
            <div className="workflow-form">
              <p>
                Inputs apply only to this local preview. Elapsed hours do not model business-day
                windows or live provider timing. A reply or booked meeting stops outreach.
              </p>
              {errors.length > 0 && (
                <ul className="notice" aria-label="Workflow validation">
                  {errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              )}
              <div className="workflow-facts">
                {[...new Set<Fact>([...usedFacts, 'meeting', 'otherCampaign', 'accountReply'])].map(
                  (f) => (
                    <Field key={f} label={conditions[f]}>
                      <Select
                        label={conditions[f]}
                        value={scenario[f] === undefined ? '' : String(scenario[f])}
                        onChange={(v) => updateScenario(f, v)}
                        options={[
                          { value: '', label: 'Unknown' },
                          { value: 'true', label: 'Yes' },
                          { value: 'false', label: 'No' },
                        ]}
                      />
                    </Field>
                  ),
                )}
                <Field label="Reply at elapsed hour (optional)">
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={scenario.replyAfterHours ?? ''}
                    onChange={(e) => {
                      setHasPreview(false);
                      setScenario({
                        ...scenario,
                        replyAfterHours: e.target.value === '' ? undefined : Number(e.target.value),
                      });
                    }}
                  />
                </Field>
              </div>
              <Button primary onClick={() => setHasPreview(true)} disabled={errors.length > 0}>
                Simulate workflow
              </Button>
              {preview && (
                <div role="status" className="workflow-results">
                  <strong>
                    {
                      {
                        invalid: 'Invalid workflow',
                        complete: 'Simulation complete',
                        stopped: 'Simulation stopped by guardrail',
                        'needs-input': 'Scenario needs more information',
                      }[preview.status]
                    }
                  </strong>
                  {!!preview.errors.length && (
                    <ul>
                      {preview.errors.map((e) => (
                        <li key={e}>{e}</li>
                      ))}
                    </ul>
                  )}
                  <ol>
                    {preview.trace.map((t, i) => (
                      <li key={i}>
                        +{t.at} h · {t.label} · {t.result}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>
          </Panel>
        </>
      )}
    </>
  );
}
