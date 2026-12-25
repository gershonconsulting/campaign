import { useEffect, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, ExternalLink, Plus, RefreshCw } from 'lucide-react';
import { type Data, uid } from './model';
import { applyDraft, knowledgeProblem, sectionsOf, statusOf } from './knowledge';
import { SectionCard, useKnowledge } from './Knowledge';
import { Materials } from './Materials';
import { type RadarStatus, isLocal, radarStatus } from './store';
import { Button, Panel } from './ui';

function RadarStep() {
  const [status, setStatus] = useState<RadarStatus | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(!isLocal);
  const check = () => {
    setBusy(true);
    setError('');
    radarStatus()
      .then(setStatus)
      .catch((e) => setError(`Radar could not be checked: ${e.message}`))
      .finally(() => setBusy(false));
  };
  useEffect(() => {
    if (!isLocal) check();
  }, []);
  return (
    <Panel className="radar-step">
      {isLocal ? (
        <p>Sign in to connect Radar.</p>
      ) : busy ? (
        <p role="status">Checking Radar…</p>
      ) : error ? (
        <p className="material-error" role="alert">
          {error}
        </p>
      ) : status?.connected ? (
        <>
          <h3>
            <Check size={20} /> Radar is connected
          </h3>
          <p>
            {status.prospects
              ? `${status.prospects.toLocaleString('en-US')} prospects are ready, ${status.top.toLocaleString('en-US')} of them graded A or A+.`
              : 'No prospects are in it yet. They will appear here as Radar collects them.'}
          </p>
        </>
      ) : (
        <>
          <h3>Radar is not connected yet</h3>
          <p>
            Open Radar and sign in with the same email you use here. Then come back and check again.
          </p>
        </>
      )}
      {!isLocal && (
        <div className="row">
          <a className="btn" href="https://radar.gershon.ai" target="_blank" rel="noreferrer">
            Open Radar
            <ExternalLink size={15} />
          </a>
          <Button onClick={check} disabled={busy}>
            <RefreshCw size={15} />
            Check again
          </Button>
        </div>
      )}
    </Panel>
  );
}

/** First visit: three questions. The answers are the Knowledge page's own sections. */
export function Onboarding({
  data,
  change,
  notify,
  navigate,
  workspace,
  beforeRequest,
  onCreate,
}: {
  data: Data;
  change: (fn: (d: Data) => Data) => void;
  notify: (s: string) => void;
  navigate: (p: string) => void;
  workspace: string;
  beforeRequest: () => Promise<unknown>;
  onCreate: () => void;
}) {
  const clientId = data.clients[0]?.id || 'main';
  const editor = useKnowledge(data, change, workspace, clientId);
  const { k, update, addIcp } = editor;
  const sections = sectionsOf(k);
  const offer = sections[0];
  const targets = sections.filter((s) => s.kind === 'icp');
  const sold = statusOf(k, offer) === 'ok';
  const known = targets.some((s) => statusOf(k, s) === 'ok');
  const [step, setStep] = useState(!sold ? 0 : !known ? 1 : 2);
  const steps = [
    { title: 'What do you sell?', done: sold },
    { title: 'Who do you sell to?', done: known },
    { title: 'Connect Radar', done: false },
  ];
  return (
    <div className="onboarding">
      <div className="page-heading">
        <div>
          <h1>{steps[step].title}</h1>
          <p>
            {
              [
                'Write it in your own words, or drop your material and correct the draft.',
                'Describe one kind of customer at a time. Each campaign will speak to one of them.',
                'Radar finds and grades your prospects. Campaign writes to them.',
              ][step]
            }
          </p>
        </div>
      </div>
      <ol className="onboarding-steps">
        {steps.map((s, i) => (
          <li key={s.title}>
            <button
              className={i === step ? 'active' : ''}
              aria-current={i === step ? 'step' : undefined}
              onClick={() => setStep(i)}
            >
              <span className="wizard-check">{s.done ? <Check size={15} /> : i + 1}</span>
              {s.title}
            </button>
          </li>
        ))}
      </ol>
      {step === 0 && (
        <>
          <SectionCard section={offer} editor={editor} />
          <Materials
            clientId={clientId}
            beforeRequest={beforeRequest}
            onDraft={(draft) => {
              update((x) => applyDraft(x, draft, uid));
              notify('Drafted. Read it, correct it, then confirm it.');
            }}
          />
        </>
      )}
      {step === 1 && (
        <>
          {targets.map((s) => (
            <SectionCard key={s.id} section={s} editor={editor} />
          ))}
          <Button className="knowledge-add" onClick={addIcp}>
            <Plus size={16} />
            {targets.length ? 'Add another customer' : 'Describe your first customer'}
          </Button>
        </>
      )}
      {step === 2 && <RadarStep />}
      <div className="onboarding-foot">
        {step > 0 ? (
          <Button onClick={() => setStep(step - 1)}>
            <ChevronLeft size={16} />
            Back
          </Button>
        ) : (
          <Button onClick={() => navigate('overview')}>Do this later</Button>
        )}
        {step < 2 ? (
          <Button primary disabled={!steps[step].done} onClick={() => setStep(step + 1)}>
            Next
            <ChevronRight size={16} />
          </Button>
        ) : (
          <Button primary disabled={!!knowledgeProblem(data, clientId)} onClick={onCreate}>
            Create your first campaign
            <ChevronRight size={16} />
          </Button>
        )}
      </div>
    </div>
  );
}
