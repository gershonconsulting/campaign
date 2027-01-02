import { useEffect, useState } from 'react';
import { Check, ChevronRight, MessageSquare, Plus, Trash2 } from 'lucide-react';
import { type Campaign, type Data, uid } from './model';
import {
  type Brief,
  type Icp,
  type Knowledge,
  type Section,
  type SectionStatus,
  type Verdict,
  applyDraft,
  audienceOf,
  briefOf,
  campaignProblem,
  icpOutline,
  judge,
  knowledgeOf,
  knowledgeProblem,
  progress,
  removeIcp,
  sectionsOf,
  setText,
  statusLabels,
  statusOf,
  targetOf,
} from './knowledge';
import { Materials } from './Materials';
import { PersonaSuggestions } from './PersonaSuggestions';
import { memberName } from './store';
import { Badge, Button, Field, Panel, Select } from './ui';

type Change = (fn: (d: Data) => Data) => void;
const tones: Record<SectionStatus, string> = {
  empty: 'draft',
  pending: 'draft',
  ok: 'connected',
  changes: 'paused',
};

/** Saved when the person leaves the field, so nothing is lost by changing page. */
function Text({
  label,
  hint,
  value,
  onSave,
  onType,
  rows = 3,
  placeholder,
}: {
  label: string;
  hint?: string;
  value: string;
  onSave: (v: string) => void;
  onType?: (written: boolean) => void;
  rows?: number;
  placeholder?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      <textarea
        key={value}
        rows={rows}
        maxLength={4000}
        defaultValue={value}
        placeholder={placeholder}
        onInput={(e) => onType?.(!!e.currentTarget.value.trim())}
        onBlur={(e) => {
          if (e.target.value.trim() !== value) onSave(e.target.value.trim());
        }}
      />
    </Field>
  );
}

/** One client's knowledge and how to change it. */
export function useKnowledge(data: Data, change: Change, workspace: string, clientId: string) {
  const [by, setBy] = useState('You');
  useEffect(() => {
    void memberName().then(setBy);
  }, []);
  const update = (fn: (k: Knowledge) => Knowledge) =>
    change((d) => ({
      ...d,
      clients: d.clients.length
        ? d.clients
        : [{ id: clientId, name: workspace, key: workspace.slice(0, 1).toUpperCase() }],
      knowledge: { ...d.knowledge, [clientId]: fn(knowledgeOf(d, clientId)) },
    }));
  return {
    k: knowledgeOf(data, clientId),
    update,
    say: (id: string, status: Verdict['status'], comment = '') =>
      update((k) => judge(k, id, status, comment, by, new Date().toISOString())),
    addIcp: (icp: Omit<Icp, 'id'> = { name: '', description: icpOutline }) =>
      update((k) => ({
        ...k,
        icps: [...k.icps, { ...icp, id: uid() }],
      })),
  };
}
export type KnowledgeEditor = ReturnType<typeof useKnowledge>;

/** One section: read it, correct it, then say whether it is right. */
export function SectionCard({ section: s, editor }: { section: Section; editor: KnowledgeEditor }) {
  const { k, update, say } = editor;
  const [comment, setComment] = useState<string | null>(null);
  // Text is saved on leaving the field. A first answer can be confirmed straight away:
  // pressing the button leaves the field first.
  const [typed, setTyped] = useState(false);
  const status = statusOf(k, s);
  const verdict = k.verdicts[s.id];
  const icp = s.kind === 'icp' ? k.icps.find((i) => `icp:${i.id}` === s.id) : undefined;
  return (
    <Panel className="knowledge-section">
      <div className="knowledge-section-head">
        <div>
          <h3>{icp ? 'Ideal customer' : s.title}</h3>
          <p className="muted">{s.hint}</p>
        </div>
        <div className="row">
          {k.drafted.includes(s.id) && <Badge tone="draft">Drafted from your material</Badge>}
          <Badge tone={tones[status]}>{statusLabels[status]}</Badge>
          {icp && (
            <button
              className="icon-btn danger"
              aria-label={`Remove ${icp.name || 'this ideal customer'}`}
              onClick={() => update((x) => removeIcp(x, icp.id))}
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </div>
      {icp && (
        <Field label="Who">
          <input
            key={icp.name}
            defaultValue={icp.name}
            maxLength={120}
            placeholder="Head of US expansion at a French software company"
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (name !== icp.name)
                update((x) => ({
                  ...x,
                  icps: x.icps.map((i) => (i.id === icp.id ? { ...i, name } : i)),
                }));
            }}
          />
        </Field>
      )}
      <Text
        label={icp ? 'Description' : s.title}
        value={icp ? icp.description : s.text}
        rows={s.required ? 8 : 4}
        onSave={(v) => update((x) => setText(x, s.id, v))}
        onType={setTyped}
      />
      {verdict && s.text && (
        <p className="knowledge-verdict">
          {status === 'pending'
            ? 'Changed since the last check. Please check it again.'
            : `${statusLabels[status]}, ${verdict.by}, ${new Date(verdict.at).toLocaleDateString()}`}
          {verdict.comment && <span>“{verdict.comment}”</span>}
        </p>
      )}
      {comment === null ? (
        <div className="row">
          <Button
            primary
            disabled={!typed && (!s.text || status === 'ok')}
            onClick={() => {
              setTyped(false);
              say(s.id, 'ok');
            }}
          >
            <Check size={16} />
            Correct
          </Button>
          <Button disabled={!s.text} onClick={() => setComment('')}>
            <MessageSquare size={16} />
            Needs changes
          </Button>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            say(s.id, 'changes', comment);
            setComment(null);
          }}
        >
          <Field label="What is wrong or missing?">
            <textarea
              autoFocus
              required
              rows={3}
              maxLength={2000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Field>
          <div className="row">
            <Button type="submit" primary disabled={!comment.trim()}>
              Save
            </Button>
            <Button onClick={() => setComment(null)}>Cancel</Button>
          </div>
        </form>
      )}
    </Panel>
  );
}

export function KnowledgeView({
  data,
  change,
  notify,
  workspace,
  beforeRequest,
}: {
  data: Data;
  change: Change;
  notify: (s: string) => void;
  workspace: string;
  beforeRequest: () => Promise<unknown>;
}) {
  const [picked, setPicked] = useState('');
  const clientId = picked || data.clients[0]?.id || 'main';
  const editor = useKnowledge(data, change, workspace, clientId);
  const { k, update, addIcp } = editor;
  const { ok, total } = progress(k);
  const problem = knowledgeProblem(data, clientId);
  const sections = sectionsOf(k);
  const cards = (kinds: Section['kind'][]) =>
    sections
      .filter((s) => kinds.includes(s.kind))
      .map((s) => <SectionCard key={clientId + s.id} section={s} editor={editor} />);
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Knowledge</h1>
          <p>What you sell and to whom. Every message is written from what you confirm here.</p>
        </div>
        {data.clients.length > 1 && (
          <Select
            label="Client"
            value={clientId}
            onChange={setPicked}
            options={data.clients.map((c) => ({ value: c.id, label: c.name }))}
          />
        )}
      </div>
      <div className="knowledge-progress">
        <span>
          {total ? `${ok} of ${total} written sections confirmed` : 'Nothing written yet'}
        </span>
        <progress max={total || 1} value={ok} aria-label="Sections confirmed" />
        <p>{problem || 'Campaigns can start.'}</p>
      </div>
      <Materials
        clientId={clientId}
        beforeRequest={beforeRequest}
        onDraft={(draft) => {
          update((x) => applyDraft(x, draft, uid));
          notify('Empty sections drafted. Read each one, correct it, then confirm it.');
        }}
      />
      {cards(['valueProp'])}
      <PersonaSuggestions
        data={data}
        editor={editor}
        notify={notify}
        onConnect={() => (location.hash = 'settings/general')}
      />
      {cards(['icp'])}
      <Button className="knowledge-add" onClick={() => addIcp()}>
        <Plus size={16} />
        Add an ideal customer
      </Button>
      {cards(['competitive', 'style'])}
    </>
  );
}

/** What this campaign is built on, read-only, next to the work it guides. */
export function KnowledgeSummary({ data, campaign }: { data: Data; campaign: Campaign }) {
  const k = knowledgeOf(data, campaign.clientId);
  const brief = briefOf(campaign);
  const target = targetOf(data, campaign);
  const rows = [
    ['Target', target ? `${target.name}\n${target.description}` : ''],
    ['This campaign offers', brief.offer],
    ['What we ask for', brief.ask],
    ['Value proposition', k.valueProp],
  ].filter(([, v]) => v.trim());
  return (
    <details className="panel knowledge-summary">
      <summary>Value proposition and target</summary>
      {rows.length ? (
        <dl>
          {rows.map(([label, value]) => (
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
  const clientProblem = knowledgeProblem(data, campaign.clientId);
  const problem = campaignProblem(data, campaign);
  const k = knowledgeOf(data, campaign.clientId);
  const brief = briefOf(campaign);
  const save = (part: Partial<Brief>) => onUpdate({ ...brief, ...part });
  const targets = sectionsOf(k).filter((s) => s.kind === 'icp');
  const target = targetOf(data, campaign);
  return (
    <>
      <div className="section-toolbar">
        <div>
          <h3>Who is this campaign for, and what does it offer?</h3>
          <p>{problem || 'The value proposition and this target are confirmed.'}</p>
        </div>
        {problem && (clientProblem || target) ? (
          <a className="btn primary" href="#knowledge">
            Open Knowledge
            <ChevronRight size={16} />
          </a>
        ) : (
          <Button primary disabled={!!problem} onClick={onNext}>
            Next: prospects
            <ChevronRight size={16} />
          </Button>
        )}
      </div>
      {brief.audience !== undefined && (
        <Panel
          className="described-people"
          title="The people you described"
          action={
            brief.search && (
              <a className="btn" href={brief.search} target="_blank" rel="noopener noreferrer">
                Open the search in Sales Navigator
              </a>
            )
          }
        >
          <Text
            label="Who this campaign is for"
            hint={
              audienceOf(campaign)
                ? 'Changing this text does not change the search.'
                : 'Not used now: an ideal customer is chosen below.'
            }
            value={brief.audience}
            onSave={(audience) => save({ audience })}
          />
          {brief.icpId && !campaign.startedAt && (
            <Button onClick={() => save({ icpId: '' })}>Use this description instead</Button>
          )}
        </Panel>
      )}
      <Panel title={brief.audience ? 'Or one of your ideal customers' : 'Target'}>
        {targets.length ? (
          <div className="target-grid" role="radiogroup" aria-label="Target">
            {targets.map((s) => {
              const id = s.id.slice(4);
              const status = statusOf(k, s);
              return (
                <button
                  key={s.id}
                  role="radio"
                  aria-checked={target?.id === id}
                  className={`source-option ${target?.id === id ? 'selected' : ''}`}
                  disabled={!!campaign.startedAt}
                  onClick={() => save({ icpId: id })}
                >
                  <strong>{s.title}</strong>
                  <Badge tone={tones[status]}>{statusLabels[status]}</Badge>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="muted">No ideal customer yet. Add one on the Knowledge page.</p>
        )}
      </Panel>
      <Panel className="brief-fields" title="Only for this campaign (optional)">
        <div className="knowledge-fields">
          <Text
            label="What this campaign offers"
            hint="Leave empty to use the value proposition as it is."
            value={brief.offer}
            onSave={(offer) => save({ offer })}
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
    </>
  );
}
