import { useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { type Campaign, type Data } from './model';
import {
  type Brief,
  type Knowledge,
  type KnowledgeField,
  briefOf,
  fieldValue,
  icpFields,
  knowledgeOf,
  knowledgeProblem,
  messageFields,
  missingFields,
  setField,
  statusLabels,
  validateKnowledge,
  valueFields,
} from './knowledge';
import { Badge, Button, Field, Panel, Select } from './ui';

type Change = (fn: (d: Data) => Data) => void;
const today = () => new Date().toLocaleDateString('en-CA');
const statusTone = (k: Knowledge) => (k.knowledge_status === 'draft' ? 'draft' : 'connected');

/** Saved when the person leaves the field, so nothing is lost by changing page. */
function Text({
  label,
  hint,
  value,
  onSave,
  rows = 3,
}: {
  label: string;
  hint: string;
  value: string;
  onSave: (v: string) => void;
  rows?: number;
}) {
  return (
    <Field label={label} hint={hint}>
      <textarea
        key={value}
        rows={rows}
        maxLength={4000}
        defaultValue={value}
        onBlur={(e) => {
          if (e.target.value.trim() !== value) onSave(e.target.value.trim());
        }}
      />
    </Field>
  );
}

export function KnowledgeView({
  data,
  change,
  notify,
  workspace,
}: {
  data: Data;
  change: Change;
  notify: (s: string) => void;
  workspace: string;
}) {
  const [picked, setPicked] = useState('');
  const clientId = picked || data.clients[0]?.id || 'main';
  const k = knowledgeOf(data, clientId);
  const missing = missingFields(k);
  const update = (fn: (k: Knowledge) => Knowledge) =>
    change((d) => ({
      ...d,
      clients: d.clients.length
        ? d.clients
        : [{ id: clientId, name: workspace, key: workspace.slice(0, 1).toUpperCase() }],
      knowledge: { ...d.knowledge, [clientId]: fn(knowledgeOf(d, clientId)) },
    }));
  const validate = (by: 'internal' | 'client') => {
    if (missing.length) {
      notify(`Still missing: ${missing.map((f) => f.label.toLowerCase()).join(', ')}.`);
      return;
    }
    update((x) => validateKnowledge(x, by, today()));
    notify(by === 'client' ? 'Client validation recorded.' : 'Validated. Campaigns can start.');
  };
  const group = (title: string, fields: KnowledgeField[]) => (
    <Panel title={title}>
      <div className="knowledge-fields">
        {fields.map((f) => (
          <Text
            key={clientId + f.key}
            label={f.required ? `${f.label} (required)` : f.label}
            hint={f.hint}
            value={fieldValue(k, f.key)}
            onSave={(v) => update((x) => setField(x, f.key, v))}
          />
        ))}
      </div>
    </Panel>
  );
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Knowledge</h1>
          <p>What is sold and to whom. Every campaign starts from this page.</p>
        </div>
        <div className="row">
          {data.clients.length > 1 && (
            <Select
              label="Client"
              value={clientId}
              onChange={setPicked}
              options={data.clients.map((c) => ({ value: c.id, label: c.name }))}
            />
          )}
          <Badge tone={statusTone(k)}>{statusLabels[k.knowledge_status]}</Badge>
          {k.knowledge_status === 'draft' && (
            <Button primary onClick={() => validate('internal')}>
              <Check size={16} />
              Validate
            </Button>
          )}
          {k.knowledge_status === 'validated_internal' && (
            <Button onClick={() => validate('client')}>
              <Check size={16} />
              Client has validated
            </Button>
          )}
        </div>
      </div>
      <div className="notice subtle knowledge-state">
        {missing.length
          ? `Still missing: ${missing.map((f) => f.label.toLowerCase()).join(', ')}. No campaign can start until these are filled in and validated.`
          : k.knowledge_status === 'draft'
            ? 'Complete. Read it once more, then validate it so campaigns can start.'
            : `Validated on ${k.knowledge_validated_client_at || k.knowledge_validated_internal_at}. Changing a field makes it a draft again.`}
      </div>
      <div className="knowledge-grid">
        {group('Value proposition', valueFields)}
        {group('Ideal customer profile', icpFields)}
        {group('For the messages', messageFields)}
      </div>
    </>
  );
}

const read = (k: Knowledge, fields: KnowledgeField[]) => fields.filter((f) => fieldValue(k, f.key));

/** The client's value proposition and ICP, read-only, next to the work they guide. */
export function KnowledgeSummary({ data, campaign }: { data: Data; campaign: Campaign }) {
  const k = knowledgeOf(data, campaign.clientId);
  const brief = briefOf(campaign);
  const rows: [string, string][] = [
    ['This campaign offers', brief.offer],
    ['This campaign targets', brief.audience],
    ['What we ask for', brief.ask],
    ...read(k, [valueFields[0], ...icpFields]).map((f): [string, string] => [
      f.label,
      fieldValue(k, f.key),
    ]),
  ];
  const shown = rows.filter(([, v]) => v);
  return (
    <details className="panel knowledge-summary" open>
      <summary>Value proposition and ICP</summary>
      {shown.length ? (
        <dl>
          {shown.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p>
          Nothing recorded yet. <a href="#knowledge">Open Knowledge</a>
        </p>
      )}
    </details>
  );
}

export function CampaignBrief({
  data,
  campaign,
  onUpdate,
  onNext,
}: {
  data: Data;
  campaign: Campaign;
  onUpdate: (b: Brief) => void;
  onNext: () => void;
}) {
  const problem = knowledgeProblem(data, campaign.clientId);
  const k = knowledgeOf(data, campaign.clientId);
  const brief = briefOf(campaign);
  const save = (part: Partial<Brief>) => onUpdate({ ...brief, ...part });
  return (
    <>
      <div className="section-toolbar">
        <div>
          <h3>Know what you sell and to whom, before the first message.</h3>
          <p>{problem || 'The value proposition and ICP are validated.'}</p>
        </div>
        <div className="row">
          <Badge tone={statusTone(k)}>{statusLabels[k.knowledge_status]}</Badge>
          {problem ? (
            <a className="btn primary" href="#knowledge">
              Open Knowledge
              <ChevronRight size={16} />
            </a>
          ) : (
            <Button primary onClick={onNext}>
              Next: prospects
              <ChevronRight size={16} />
            </Button>
          )}
        </div>
      </div>
      <div className="knowledge-grid two">
        <KnowledgeSummary data={data} campaign={campaign} />
        <Panel title="Only for this campaign (optional)">
          <div className="knowledge-fields">
            <Text
              label="What this campaign offers"
              hint="Leave empty to use the value proposition as it is."
              value={brief.offer}
              onSave={(offer) => save({ offer })}
            />
            <Text
              label="Who this campaign targets"
              hint="The part of the ICP to reach. Leave empty for the whole ICP."
              value={brief.audience}
              onSave={(audience) => save({ audience })}
            />
            <Text
              label="What we ask for"
              hint="A call, a visit to the booth, an introduction…"
              value={brief.ask}
              onSave={(ask) => save({ ask })}
              rows={2}
            />
          </div>
        </Panel>
      </div>
    </>
  );
}
