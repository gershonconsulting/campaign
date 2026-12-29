import { useState } from 'react';
import { Sparkles, Undo2 } from 'lucide-react';
import { type Campaign, type Data, renderVariables, stepLabels } from './model';
import { campaignBooking } from './booking';
import { campaignProblem, targetOf } from './knowledge';
import { isLocal, writerAction } from './store';
import { Button, Panel } from './ui';

type Suggestion = { stepId: string; text: string; reason: string; sources: string[] };

/** Proposes a text for each step. Nothing changes until the user takes one. */
export function Writer({
  data,
  campaign,
  onText,
  beforeRequest,
}: {
  data: Data;
  campaign: Campaign;
  onText: (texts: Record<string, string>) => void;
  beforeRequest: () => Promise<unknown>;
}) {
  const [items, setItems] = useState<Suggestion[]>([]);
  const [previous, setPrevious] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (campaign.status !== 'Draft' || campaign.startedAt) return null;
  const problem = campaignProblem(data, campaign);
  const target = targetOf(data, campaign);
  const enrolled = data.enrollments.find((e) => e.campaignId === campaign.id);
  const person = data.people.find((p) => p.id === enrolled?.personId) || {};
  const sender = data.senders.find((s) => s.id === campaign.senderId);
  const use = (chosen: Suggestion[]) => {
    const current = Object.fromEntries(
      chosen.map((s) => [s.stepId, campaign.steps.find((x) => x.id === s.stepId)?.body || '']),
    );
    setPrevious({ ...current, ...previous });
    onText(Object.fromEntries(chosen.map((s) => [s.stepId, s.text])));
  };
  const undo = (id: string) => {
    onText({ [id]: previous[id] });
    const { [id]: _done, ...rest } = previous;
    setPrevious(rest);
  };
  async function write() {
    setBusy(true);
    setError('');
    try {
      await beforeRequest();
      const { suggestions } = await writerAction('write-messages', { campaignId: campaign.id });
      setItems(suggestions);
      setPrevious({});
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }
  const writableSteps = campaign.steps.filter((s) =>
    ['invite', 'message', 'inmail'].includes(s.type),
  );
  const shown = items.filter((s) => writableSteps.some((x) => x.id === s.stepId));
  const open = shown.filter((s) => !(s.stepId in previous));
  return (
    <Panel className="writer">
      <div className="knowledge-section-head">
        <div>
          <h3>Messages for {target?.name || 'your target'}</h3>
          <p className="muted">
            {problem ||
              (isLocal
                ? 'Sign in to have messages written from your knowledge and material.'
                : 'Written from your confirmed knowledge and your marketing material. You choose what to keep.')}
          </p>
        </div>
        <div className="row">
          {open.length > 1 && <Button onClick={() => use(open)}>Use all</Button>}
          <Button primary disabled={busy || !!problem || isLocal} onClick={write}>
            <Sparkles size={16} />
            {busy ? 'Writing…' : items.length ? 'Write again' : 'Write the messages'}
          </Button>
        </div>
      </div>
      {error && (
        <p className="material-error" role="alert">
          {error}
        </p>
      )}
      {items.length > 0 && shown.length < writableSteps.length && (
        <p className="muted">Some steps have no proposal. Write again, or write those yourself.</p>
      )}
      {shown.map((s) => {
        const step = writableSteps.find((x) => x.id === s.stepId)!;
        const used = s.stepId in previous;
        return (
          <article className="suggestion" key={s.stepId}>
            <strong>
              {writableSteps.indexOf(step) + 1}. {stepLabels[step.type]}
            </strong>
            <p className="suggestion-text">
              {renderVariables(s.text, person, sender, campaignBooking(data, campaign)).text}
            </p>
            <small>
              {s.reason}
              {s.sources.length > 0 && ` Based on: ${s.sources.join(', ')}.`}
            </small>
            <div className="row">
              {used ? (
                <Button onClick={() => undo(s.stepId)}>
                  <Undo2 size={16} />
                  Undo
                </Button>
              ) : (
                <>
                  <Button primary onClick={() => use([s])}>
                    Use this text
                  </Button>
                  <Button onClick={() => setItems(items.filter((x) => x !== s))}>Dismiss</Button>
                </>
              )}
            </div>
          </article>
        );
      })}
    </Panel>
  );
}
