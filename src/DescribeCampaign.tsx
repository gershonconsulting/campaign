import { useState } from 'react';
import { ChevronLeft, ExternalLink, Sparkles, X } from 'lucide-react';
import { type Data, stepLabels } from './model';
import { knowledgeOf, sectionsOf, statusOf } from './knowledge';
import {
  type CampaignPlan,
  filterLabels,
  isEmptySearch,
  salesNavigatorUrl,
  withoutValue,
} from './plan';
import { salesNavigatorSource } from '../supabase/functions/_shared/prospect-lists';
import { isLocal, writerAction } from './store';
import { Button, Field, Panel, Select } from './ui';

/** Kept by the app, so that opening another page does not lose it. */
export type Describing = {
  clientId: string;
  senderId: string;
  description: string;
  plan: CampaignPlan | null;
  /** A search the user adjusted in Sales Navigator and pasted back. */
  ownUrl: string;
};
export const blankDescription = (data: Data): Describing => {
  const clientId = data.clients[0]?.id || '';
  return {
    clientId,
    senderId: data.senders.find((s) => s.clientId === clientId)?.id || '',
    description: '',
    plan: null,
    ownUrl: '',
  };
};
const examples =
  'For example: I want to meet founders of French software companies with 11 to 200 people who plan to sell in the United States. Offer them a free 20-minute review of their US market. In English, friendly and short.';

/** The user describes a campaign; the search and the messages are drafted for approval. */
export function DescribeCampaign({
  data,
  value,
  onChange,
  onTemplate,
  onApprove,
  beforeRequest,
}: {
  data: Data;
  value: Describing;
  onChange: (v: Describing) => void;
  onTemplate: () => void;
  onApprove: (plan: CampaignPlan, searchUrl: string) => Promise<void>;
  beforeRequest: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { plan, description, ownUrl } = value;
  const set = (part: Partial<Describing>) => onChange({ ...value, ...part });
  const edit = (part: Partial<CampaignPlan>) => set({ plan: { ...plan!, ...part } });
  const senders = data.senders.filter((s) => s.clientId === value.clientId);
  const k = knowledgeOf(data, value.clientId);
  const offerConfirmed = statusOf(k, sectionsOf(k)[0]) === 'ok';

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }
  const draft = () =>
    run(async () => {
      await beforeRequest();
      const { plan } = await writerAction('plan-campaign', {
        clientId: value.clientId,
        description,
      });
      set({ plan, ownUrl: '' });
      scrollTo({ top: 0, behavior: 'instant' });
    });
  const approve = () =>
    run(async () => {
      const url = ownUrl.trim()
        ? salesNavigatorSource(ownUrl).url
        : salesNavigatorUrl(plan!.search);
      await onApprove(plan!, url);
    });
  const failed = error && (
    <p className="material-error" role="alert">
      {error}
    </p>
  );
  const confirmOffer = !offerConfirmed && (
    <div className="notice">
      <p>
        Your value proposition is not confirmed yet, so the messages rely on your description only.{' '}
        <a href="#knowledge">Confirm it in Knowledge</a>: a campaign cannot start before that.
      </p>
    </div>
  );

  if (!plan)
    return (
      <div className="describe">
        <div className="page-heading">
          <div>
            <h1>What is this campaign for?</h1>
            <p>
              Say who you want to reach, why, and what you offer them. You get a Sales Navigator
              search and the messages to check.
            </p>
          </div>
        </div>
        <Panel>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy) draft();
            }}
          >
            {data.clients.length > 1 && (
              <Field label="Client">
                <Select
                  value={value.clientId}
                  onChange={(clientId) =>
                    set({
                      clientId,
                      senderId: data.senders.find((s) => s.clientId === clientId)?.id || '',
                    })
                  }
                  options={data.clients.map((c) => ({ value: c.id, label: c.name }))}
                />
              </Field>
            )}
            <Field label="Describe the campaign" hint={examples}>
              <textarea
                autoFocus
                required
                rows={7}
                minLength={20}
                maxLength={4000}
                value={description}
                disabled={busy}
                onChange={(e) => set({ description: e.target.value })}
              />
            </Field>
            {confirmOffer}
            {isLocal && <p className="muted">Sign in to have the campaign drafted for you.</p>}
            {failed}
            <div className="describe-foot">
              <Button onClick={onTemplate}>Start from a template instead</Button>
              <Button
                primary
                type="submit"
                disabled={busy || isLocal || !value.clientId || description.trim().length < 20}
              >
                <Sparkles size={16} />
                {busy ? 'Drafting, about a minute…' : 'Draft the campaign'}
              </Button>
            </div>
          </form>
        </Panel>
      </div>
    );

  const url = salesNavigatorUrl(plan.search);
  const noSearch = !ownUrl.trim() && isEmptySearch(plan.search);
  return (
    <div className="describe">
      <button className="back-link" disabled={busy} onClick={() => set({ plan: null })}>
        <ChevronLeft size={15} /> Change the description
      </button>
      <div className="page-heading">
        <div>
          <h1>Check your campaign</h1>
          <p>Correct anything you like. Approving creates a draft: nothing is sent yet.</p>
        </div>
      </div>
      <Panel title="1. Who it is for">
        <Field label="Campaign name" hint="The next campaign number is added in front.">
          <input
            maxLength={120}
            value={plan.name}
            onChange={(e) => edit({ name: e.target.value })}
          />
        </Field>
        <Field label="The people you want to reach">
          <textarea
            rows={4}
            maxLength={2000}
            value={plan.audience}
            onChange={(e) => edit({ audience: e.target.value })}
          />
        </Field>
        <div className="form-grid">
          <Field label="What you offer them">
            <textarea
              rows={3}
              maxLength={1000}
              value={plan.offer}
              onChange={(e) => edit({ offer: e.target.value })}
            />
          </Field>
          <Field label="What you ask for">
            <textarea
              rows={3}
              maxLength={1000}
              value={plan.ask}
              onChange={(e) => edit({ ask: e.target.value })}
            />
          </Field>
        </div>
      </Panel>
      <Panel
        title="2. The Sales Navigator search"
        action={
          !noSearch && (
            <a
              className="btn"
              href={ownUrl.trim() || url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open in Sales Navigator <ExternalLink size={15} />
            </a>
          )
        }
      >
        {ownUrl.trim() ? (
          <p className="muted">The search you pasted below is used instead of these filters.</p>
        ) : (
          <dl className="search-filters">
            {plan.search.filters.map((f) => (
              <div key={f.type}>
                <dt>{filterLabels[f.type]}</dt>
                <dd>
                  {f.values.map((v) => (
                    <span
                      key={`${v.text}${v.excluded}`}
                      className={`filter-value ${v.excluded ? 'excluded' : ''}`}
                    >
                      {v.excluded ? `Not ${v.text}` : v.text}
                      <button
                        type="button"
                        aria-label={`Remove ${v.text}`}
                        onClick={() => edit({ search: withoutValue(plan.search, f.type, v) })}
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ))}
                </dd>
              </div>
            ))}
            {plan.search.keywords && (
              <div>
                <dt>Keywords</dt>
                <dd>
                  <span className="filter-value">
                    {plan.search.keywords}
                    <button
                      type="button"
                      aria-label="Remove the keywords"
                      onClick={() => edit({ search: { ...plan.search, keywords: '' } })}
                    >
                      <X size={13} />
                    </button>
                  </span>
                </dd>
              </div>
            )}
          </dl>
        )}
        {noSearch && <p className="material-error">Keep at least one filter, or paste a search.</p>}
        {plan.notCovered.length > 0 && !ownUrl.trim() && (
          <p className="notice">
            Not in the search, add it in Sales Navigator if it matters: {plan.notCovered.join(', ')}
            .
          </p>
        )}
        <Field
          label="Changed the search in Sales Navigator? Paste its address here"
          hint="Leave empty to use the search above."
        >
          <input
            type="url"
            value={ownUrl}
            placeholder="https://www.linkedin.com/sales/search/people?…"
            onChange={(e) => set({ ownUrl: e.target.value })}
          />
        </Field>
      </Panel>
      <Panel title="3. The messages">
        {plan.steps.map((s, i) => (
          <Field
            key={i}
            label={
              s.type === 'invite'
                ? `${stepLabels.invite} (${s.text.length} of 300 characters)`
                : `Message ${i}, ${
                    i === 1
                      ? s.days
                        ? `${s.days} day${s.days === 1 ? '' : 's'} after they accept`
                        : 'as soon as they accept'
                      : `${s.days} day${s.days === 1 ? '' : 's'} later without a reply`
                  }`
            }
            hint={
              s.type === 'invite' && !s.text.trim()
                ? 'The invitation goes out without a note.'
                : s.reason
            }
          >
            <textarea
              rows={s.type === 'invite' ? 3 : 6}
              maxLength={s.type === 'invite' ? 300 : 4000}
              value={s.text}
              onChange={(e) =>
                edit({
                  steps: plan.steps.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)),
                })
              }
            />
          </Field>
        ))}
        <p className="muted">
          {'{{firstName | there}}'} becomes each person's first name. A reply stops the messages.
        </p>
      </Panel>
      <Panel>
        <Field label="Sent from">
          <Select
            value={value.senderId}
            onChange={(senderId) => set({ senderId })}
            options={[
              { value: '', label: 'Select an account' },
              ...senders.map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
        </Field>
        {confirmOffer}
        {failed}
        <div className="describe-foot">
          <p className="muted">
            Approving adds the people this search finds, and new ones every hour. You press Start
            when you are ready.
          </p>
          <Button
            primary
            onClick={approve}
            disabled={
              busy ||
              noSearch ||
              !value.senderId ||
              !plan.name.trim() ||
              !plan.audience.trim() ||
              plan.steps.some((s) => s.type === 'message' && !s.text.trim())
            }
          >
            {busy ? 'Creating…' : 'Approve and create the draft'}
          </Button>
        </div>
      </Panel>
    </div>
  );
}
