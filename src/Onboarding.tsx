import { useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { type Data, uid, usesRadar } from './model';
import { applyDraft, knowledgeProblem, sectionsOf, statusOf } from './knowledge';
import { SectionCard, useKnowledge } from './Knowledge';
import { Materials } from './Materials';
import { PersonaSuggestions } from './PersonaSuggestions';
import { LinkedInStep } from './LinkedInStep';
import { useLinkedInConnect } from './LiveEngine';
import { RadarConnection } from './RadarConnection';
import { Button } from './ui';

/** First visit: what is sold, to whom, then LinkedIn. Radar comes last, is optional, and is
 * left out when Settings says No to it. The answers are the Knowledge page's own sections. */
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
  const linkedIn = useLinkedInConnect(data, notify);
  const connected = !linkedIn.loading && !linkedIn.error && linkedIn.step === 'connected';
  const steps = [
    {
      title: 'What do you sell?',
      hint: 'Write it in your own words, or drop your material and correct the draft.',
      done: sold,
    },
    {
      title: 'Who do you sell to?',
      hint: 'Describe one kind of customer at a time. Each campaign will speak to one of them.',
      done: known,
    },
    {
      title: 'Connect LinkedIn',
      hint: 'Campaign sends your invitations and messages from your own account.',
      done: connected,
    },
    ...(usesRadar(data)
      ? [
          {
            title: 'Connect Radar',
            hint: 'Optional. Radar finds and grades prospects for you. You can do this later in Settings.',
            done: false,
          },
        ]
      : []),
  ];
  const last = step >= steps.length - 1;
  return (
    <div className="onboarding">
      <div className="page-heading">
        <div>
          <h1>{steps[step].title}</h1>
          <p>{steps[step].hint}</p>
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
              {i === 3 && <small>Optional</small>}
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
          <PersonaSuggestions
            data={data}
            editor={editor}
            notify={notify}
            onConnect={() => setStep(3)}
          />
          {targets.map((s) => (
            <SectionCard key={s.id} section={s} editor={editor} />
          ))}
          <Button className="knowledge-add" onClick={() => addIcp()}>
            <Plus size={16} />
            {targets.length ? 'Add another customer' : 'Describe your first customer'}
          </Button>
        </>
      )}
      {step === 2 && <LinkedInStep linkedIn={linkedIn} connected={connected} />}
      {step === 3 && <RadarConnection />}
      <div className="onboarding-foot">
        {step > 0 ? (
          <Button onClick={() => setStep(step - 1)}>
            <ChevronLeft size={16} />
            Back
          </Button>
        ) : (
          <Button onClick={() => navigate('overview')}>Do this later</Button>
        )}
        {!last ? (
          <Button primary disabled={!steps[step].done} onClick={() => setStep(step + 1)}>
            Next
            <ChevronRight size={16} />
          </Button>
        ) : (
          <Button
            primary
            disabled={!!knowledgeProblem(data, clientId) || !connected}
            onClick={onCreate}
          >
            Create your first campaign
            <ChevronRight size={16} />
          </Button>
        )}
      </div>
    </div>
  );
}
