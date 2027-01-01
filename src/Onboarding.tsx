import { useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Globe, Plus, Sparkles } from 'lucide-react';
import { type Data, uid, usesRadar } from './model';
import { applyDraft, knowledgeProblem, sectionsOf, statusOf } from './knowledge';
import { SectionCard, useKnowledge } from './Knowledge';
import { Materials } from './Materials';
import { LeadPersonas } from './LeadPersonas';
import { LinkedInStep } from './LinkedInStep';
import { useLinkedInConnect } from './LiveEngine';
import { profileName, readProfile, readWebsite, siteName, startOf } from './onboarding';
import { RadarConnection } from './RadarConnection';
import { ReportEmails } from './ReportEmails';
import { SignalSuggestions } from './SignalSuggestions';
import type { Choices } from './signals';
import {
  isLocal,
  materials,
  readOwnProfile,
  readSite,
  saveSignals,
  signalsInfo,
  teamList,
  writerAction,
} from './store';
import Team from './Team';
import type { Tone } from './tone';
import { Button, Field, Panel } from './ui';

const stepNames: Record<Tone, string> = {
  good: 'Done',
  near: 'To check',
  bad: 'Not started',
  none: 'Optional',
};

/** First visit. Two answers, a LinkedIn profile and a website, then Campaign prepares each step
 * and the user checks it: customers from Sales Navigator, Knowledge from the website, signals,
 * and last Radar (optional), the report's addresses and the people with access. */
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
  const rivals = sections.find((s) => s.kind === 'competitive')!;
  const targets = sections.filter((s) => s.kind === 'icp');
  const start = startOf(data);
  const linkedIn = useLinkedInConnect(data, notify);
  const connected = !linkedIn.loading && !linkedIn.error && linkedIn.step === 'connected';

  const [signals, setSignals] = useState<Choices | null>(null);
  useEffect(() => {
    signalsInfo()
      .then((i) => setSignals(i.choices))
      .catch(() => {});
  }, []);
  async function keepSignals(next: Choices) {
    const before = signals;
    setSignals(next);
    try {
      await saveSignals(next);
    } catch (e) {
      setSignals(before);
      notify(`Not saved: ${(e as Error).message}`);
    }
  }

  const started = !!readProfile(start.linkedin) && !!readWebsite(start.website);
  const sold = statusOf(k, offer) === 'ok';
  const known = targets.some((s) => statusOf(k, s) === 'ok');
  const steps: { title: string; short: string; hint: string; tone: Tone }[] = [
    {
      title: 'Welcome. Two things to start',
      short: 'You',
      hint: 'Your LinkedIn profile and your company website. Campaign prepares the rest and you check it.',
      tone: started ? 'good' : start.linkedin || start.website ? 'near' : 'bad',
    },
    {
      title: 'Who do you sell to?',
      short: 'Customers',
      hint: 'Connect LinkedIn, and your Sales Navigator leads become ideal customers. Confirm at least one.',
      tone: known ? 'good' : targets.some((s) => s.text) ? 'near' : 'bad',
    },
    {
      title: 'What do you sell?',
      short: 'Knowledge',
      hint: 'Written from your website. Correct it, then confirm it: every message is written from this.',
      tone: sold ? 'good' : offer.text ? 'near' : 'bad',
    },
    {
      title: 'When is a lead worth contacting?',
      short: 'Signals',
      hint: 'Leads who show these signals are contacted first.',
      tone: signals && Object.keys(signals).length ? 'good' : 'bad',
    },
    {
      title: 'Reports and people',
      short: 'Reports and people',
      hint: usesRadar(data)
        ? 'Connect your Radar lists, choose who receives the report, and who can open this account.'
        : 'Choose who receives the report, and who can open this account.',
      tone: data.settings.reportEmails?.length ? 'good' : 'none',
    },
  ];
  const [step, setStep] = useState(() => {
    const next = steps.slice(0, 3).findIndex((s) => s.tone !== 'good');
    return next < 0 ? 3 : next;
  });
  useEffect(() => {
    // In braces: recent browsers return a promise, which React would call as a cleanup.
    scrollTo({ top: 0, behavior: 'instant' });
  }, [step]);

  // The documents already read, so nothing is read twice.
  const [docs, setDocs] = useState<string[] | null>(null);
  const loadDocs = () =>
    materials(clientId)
      .then((m) => setDocs(m.map((x) => x.name)))
      .catch(() => setDocs([]));
  useEffect(() => void loadDocs(), [clientId]);

  // The draft starts as soon as the website is read, and again after the trip to LinkedIn's
  // sign-in, which interrupts it. Customers come from the leads, so only the offer is taken.
  const [drafting, setDrafting] = useState(false),
    [draftError, setDraftError] = useState('');
  const tried = useRef(false);
  async function draft() {
    tried.current = true;
    setDrafting(true);
    setDraftError('');
    try {
      await beforeRequest();
      const { draft } = await writerAction('draft-knowledge', { clientId });
      update((x) => applyDraft(x, { ...draft, icps: [] }, uid));
    } catch (e) {
      setDraftError((e as Error).message);
    }
    setDrafting(false);
  }
  useEffect(() => {
    if (!isLocal && docs?.length && !offer.text && !tried.current) void draft();
  }, [docs, offer.text]);

  // The user's own profile, once: the writer learns who signs the messages.
  const [other, setOther] = useState('');
  const asked = useRef(false);
  useEffect(() => {
    if (isLocal || !connected || !docs || asked.current) return;
    if (docs.includes('My LinkedIn profile')) return;
    asked.current = true;
    readOwnProfile(clientId)
      .then(({ slug, name }) => {
        const typed = profileName(start.linkedin);
        if (slug && typed && profileName(`linkedin.com/in/${slug}`) !== typed)
          setOther(name || slug);
      })
      .catch(() => {}); // Useful, never required.
  }, [connected, docs]);

  const last = step === steps.length - 1;
  const draftCampaign = data.campaigns.find((c) => c.status === 'Draft');
  const problem = knowledgeProblem(data, clientId);
  const missing = !connected || !known ? 1 : problem ? 2 : -1;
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
          <li key={s.short}>
            <button
              className={`tone-${s.tone} ${i === step ? 'active' : ''}`}
              aria-current={i === step ? 'step' : undefined}
              onClick={() => setStep(i)}
            >
              <span className="wizard-check">
                {s.tone === 'good' ? <Check size={15} /> : i + 1}
              </span>
              <span>
                {s.short}
                <small>{stepNames[s.tone]}</small>
              </span>
            </button>
          </li>
        ))}
      </ol>
      {step === 0 && (
        <StartForm
          data={data}
          change={change}
          clientId={clientId}
          workspace={workspace}
          docs={docs}
          beforeRequest={beforeRequest}
          onRead={() => {
            tried.current = false;
            void loadDocs();
          }}
          onDone={() => setStep(1)}
        />
      )}
      {step === 1 && (
        <>
          {other && (
            <div className="notice" role="alert">
              You connected the LinkedIn account of {other}, not the profile you gave.{' '}
              <button className="link-button" onClick={() => setStep(0)}>
                Change the profile
              </button>{' '}
              or{' '}
              <button className="link-button" onClick={() => navigate('settings/linkedin')}>
                see the account
              </button>
              .
            </div>
          )}
          {!connected && <LinkedInStep linkedIn={linkedIn} connected={connected} />}
          {connected && !isLocal && (
            <LeadPersonas {...{ data, editor, notify, clientId, beforeRequest }} />
          )}
          {targets.map((s) => (
            <SectionCard key={s.id} section={s} editor={editor} />
          ))}
          <Button className="knowledge-add" onClick={() => addIcp()}>
            <Plus size={16} />
            {targets.length ? 'Add another customer' : 'Describe a customer myself'}
          </Button>
        </>
      )}
      {step === 2 && (
        <>
          {drafting && (
            <div className="notice subtle" role="status">
              Writing this from your website. It can take a minute, and you can go on meanwhile.
            </div>
          )}
          {draftError && (
            <div className="notice" role="alert">
              {draftError}{' '}
              <button className="link-button" onClick={() => void draft()}>
                Try again
              </button>
            </div>
          )}
          <SectionCard section={offer} editor={editor} />
          <SectionCard section={rivals} editor={editor} />
          <Materials
            clientId={clientId}
            beforeRequest={beforeRequest}
            onDraft={(d) => {
              update((x) => applyDraft(x, d, uid));
              notify('Drafted. Read it, correct it, then confirm it.');
            }}
          />
        </>
      )}
      {step === 3 && signals && (
        <SignalSuggestions
          choices={signals}
          onSave={keepSignals}
          {...{ clientId, beforeRequest, navigate }}
        />
      )}
      {step === 4 && (
        <>
          {usesRadar(data) && <RadarConnection />}
          <Panel title="Who receives the report?">
            <p className="muted">
              Monday to Friday at 5:30 PM, New York time, once your first campaign has started: what
              was sent, who accepted and who replied.
            </p>
            <ReportEmails data={data} change={change} />
          </Panel>
          {!isLocal && <Team workspace={workspace} notify={notify} />}
          {missing >= 0 && (
            <div className="notice" role="status">
              {!connected ? 'Connect LinkedIn first.' : problem}{' '}
              <button className="link-button" onClick={() => setStep(missing)}>
                Go there
              </button>
            </div>
          )}
        </>
      )}
      <div className="onboarding-foot">
        {step > 0 ? (
          <Button onClick={() => setStep(step - 1)}>
            <ChevronLeft size={16} />
            Back
          </Button>
        ) : (
          <Button onClick={() => navigate('overview')}>Do this later</Button>
        )}
        {last ? (
          <Button
            primary
            disabled={missing >= 0}
            onClick={() => {
              // "Get started" stays in the menu until here, so no step is lost by leaving.
              change((d) => ({
                ...d,
                settings: { ...d.settings, onboarding: { ...startOf(d), done: true } },
              }));
              if (draftCampaign) navigate(`campaigns/${draftCampaign.id}`);
              else onCreate();
            }}
          >
            {draftCampaign ? 'Open your first campaign' : 'Create your first campaign'}
            <ChevronRight size={16} />
          </Button>
        ) : (
          step > 0 && (
            <Button
              primary
              disabled={step < 3 && steps[step].tone !== 'good'}
              onClick={() => setStep(step + 1)}
            >
              Next
              <ChevronRight size={16} />
            </Button>
          )
        )}
      </div>
    </div>
  );
}

function StartForm({
  data,
  change,
  clientId,
  workspace,
  docs,
  beforeRequest,
  onRead,
  onDone,
}: {
  data: Data;
  change: (fn: (d: Data) => Data) => void;
  clientId: string;
  workspace: string;
  docs: string[] | null;
  beforeRequest: () => Promise<unknown>;
  onRead: () => void;
  onDone: () => void;
}) {
  const saved = startOf(data);
  const [linkedin, setLinkedin] = useState(saved.linkedin),
    [website, setWebsite] = useState(saved.website),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [unread, setUnread] = useState(false);
  useEffect(() => {
    // Whoever gave the access usually typed the profile already.
    if (!saved.linkedin && !isLocal)
      teamList()
        .then((t) => {
          const mine = readProfile(t?.find((m) => m.me)?.linkedin_url || '');
          if (mine) setLinkedin((v) => v || mine);
        })
        .catch(() => {});
  }, []);
  const site = siteName(website);
  async function submit() {
    const profile = readProfile(linkedin);
    const url = readWebsite(website);
    if (!profile)
      return setError('Paste your LinkedIn profile address, like linkedin.com/in/name.');
    if (!url) return setError('Enter your company website, like company.com.');
    setError('');
    setUnread(false);
    setBusy(true);
    change((d) => ({
      ...d,
      clients: d.clients.length
        ? d.clients
        : [{ id: clientId, name: workspace, key: workspace.slice(0, 1).toUpperCase() }],
      settings: { ...d.settings, onboarding: { ...startOf(d), linkedin: profile, website: url } },
    }));
    if (!isLocal && (!docs?.includes(`Website ${site}`) || url !== saved.website))
      try {
        await beforeRequest();
        await readSite(clientId, url);
        onRead();
      } catch (e) {
        setError((e as Error).message);
        setUnread(true);
        setBusy(false);
        return;
      }
    setBusy(false);
    onDone();
  }
  return (
    <Panel className="start-form">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Your LinkedIn profile" hint="The account your invitations will come from.">
          <input
            required
            inputMode="url"
            placeholder="https://www.linkedin.com/in/your-name"
            value={linkedin}
            onChange={(e) => setLinkedin(e.target.value)}
          />
        </Field>
        <Field
          label="Your company website"
          hint="Campaign reads its public pages to learn what you sell."
        >
          <input
            required
            inputMode="url"
            placeholder="company.com"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
          />
        </Field>
        {error && (
          <p className="material-error" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          <Button type="submit" primary disabled={busy}>
            {busy ? <Globe size={16} /> : <Sparkles size={16} />}
            {busy ? `Reading ${site}…` : unread ? 'Try again' : 'Prepare my account'}
          </Button>
          {unread && <Button onClick={onDone}>Continue without the website</Button>}
        </div>
      </form>
    </Panel>
  );
}
