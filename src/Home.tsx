import {
  ArrowRight,
  CalendarClock,
  Check,
  Clock,
  Gauge,
  FileSpreadsheet,
  GitBranch,
  Link2,
  ListChecks,
  Mail,
  MessageSquare,
  PenLine,
  Power,
  Send,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';

// Public home page, shown to visitors who are not signed in.
// Product copy only: no customer names, numbers or data.
export const homeSteps = [
  {
    icon: Link2,
    title: 'Connect your LinkedIn account',
    text: 'One secure connection, a couple of minutes. Campaign then works from your own account, in your name.',
  },
  {
    icon: PenLine,
    title: 'Build one campaign',
    text: 'Bring in your prospects, then write an invitation, a first message and a follow-up, with the waiting time you choose between each.',
  },
  {
    icon: Send,
    title: 'Let it run',
    text: 'Campaign sends a few at a time, inside your daily limits and working hours. You see every step as it happens.',
  },
] as const;

export const homeProblems = [
  {
    title: 'It eats the week',
    text: 'Finding the profile, sending the invitation, remembering who accepted, writing again four days later. For every single prospect.',
  },
  {
    title: 'LinkedIn sets a ceiling',
    text: 'Each account can only send so many invitations. Spend them carelessly and the week is gone before the best prospects are reached.',
  },
  {
    title: 'Follow-ups get forgotten',
    text: 'The second message is the one that gets the answer, and it is the one nobody has time to send.',
  },
] as const;

export const homeFeatures = [
  {
    icon: FileSpreadsheet,
    title: 'Prospects from where you already work',
    text: 'Upload a CSV or paste a Sales Navigator search. Sales Navigator lists keep filling with new matches; CSV lists stay exactly as you uploaded them.',
  },
  {
    icon: ListChecks,
    title: 'A sequence builder you can read',
    text: 'Invitation, message, follow-up, and the delay between them, laid out step by step. No hidden logic, no scripts.',
  },
  {
    icon: GitBranch,
    title: 'Different paths for different answers',
    text: 'Decide what happens when someone accepts and what happens when they do not, and preview the whole path before anything is sent.',
  },
  {
    icon: MessageSquare,
    title: 'Your words, person by person',
    text: 'Use one message for the whole list or write a specific text for each contact. Campaign sends exactly what you wrote.',
  },
  {
    icon: Mail,
    title: 'A daily report in your inbox',
    text: 'What went out today, over the last seven days and since the start, plus anything that needs your attention.',
  },
] as const;

export const homeFaq = [
  {
    q: 'Can my LinkedIn account get restricted?',
    a: 'Any tool that sends on LinkedIn carries some risk, and Campaign is built to keep it low: a daily ceiling on invitations and messages, sending only in your working hours, a few minutes between each send, and an automatic pause when LinkedIn refuses one.',
  },
  {
    q: 'Does Campaign write the messages for me?',
    a: 'No. You write them. Campaign has no AI writing: it sends your text, to the people you chose, at the pace you set.',
  },
  {
    q: 'Who can I contact?',
    a: 'People on the lists you bring in. New contacts receive an invitation first; people you are already connected to can receive a message directly.',
  },
  {
    q: 'Can I stop a campaign once it has started?',
    a: 'Yes. A campaign can be paused at any time, and one switch stops all sending for the whole workspace.',
  },
  {
    q: 'How do I get access?',
    a: 'Campaign is open by invitation. Your workspace administrator adds your email address, and you sign in with a link sent to that address.',
  },
] as const;

export const homeSafeguards = [
  {
    icon: Gauge,
    title: 'Daily limits',
    text: 'A ceiling on invitations and messages per day, enforced on every single send.',
  },
  {
    icon: CalendarClock,
    title: 'Working hours only',
    text: 'Nothing leaves outside the days and hours you set for your account.',
  },
  {
    icon: ShieldCheck,
    title: 'No blind retries',
    text: 'When LinkedIn refuses a send, Campaign records why and pauses instead of trying again.',
  },
  {
    icon: Power,
    title: 'One switch stops everything',
    text: 'Sending can be turned off for the whole workspace at any moment.',
  },
] as const;

export default function Home({ onSignIn }: { onSignIn: () => void }) {
  return (
    <div className="home">
      <header className="home-nav">
        <a className="home-brand" href="/" aria-label="Campaign by Gershon.AI">
          <span className="brand-mark">
            <Send size={18} />
          </span>
          <span>
            Campaign <em>by Gershon.AI</em>
          </span>
        </a>
        <div className="home-links" role="navigation" aria-label="Sections">
          <a href="#how">How it works</a>
          <a href="#features">Features</a>
          <a href="#safety">Account safety</a>
          <a href="#faq">FAQ</a>
        </div>
        <button className="btn" onClick={onSignIn}>
          Sign in
        </button>
      </header>

      <main>
        <section className="home-hero">
          <div className="home-hero-copy">
            <div className="eyebrow">LINKEDIN OUTREACH ON AUTOPILOT</div>
            <h1>More conversations from LinkedIn, without the manual work.</h1>
            <p>
              Campaign sends your invitations, messages and follow-ups from your own LinkedIn
              account. Written by you, sent at a human pace, always inside the limits you set.
            </p>
            <div className="home-actions">
              <button className="btn primary" onClick={onSignIn}>
                Sign in <ArrowRight size={16} />
              </button>
              <a className="btn" href="#how">
                How it works
              </a>
            </div>
            <small>Access is by invitation.</small>
          </div>

          <div className="home-sequence" aria-label="Example of a three-step sequence">
            <div className="home-sequence-head">
              <span>Example sequence</span>
              <span className="home-chip">3 steps</span>
            </div>
            <ol>
              <li>
                <span className="home-dot">
                  <UserPlus size={16} />
                </span>
                <div>
                  <strong>Invitation</strong>
                  <p>A short note that says why you are reaching out.</p>
                </div>
                <span className="home-state done">
                  <Check size={13} /> Sent
                </span>
              </li>
              <li className="home-wait">
                <Clock size={13} /> Wait 2 days after they accept
              </li>
              <li>
                <span className="home-dot">
                  <MessageSquare size={16} />
                </span>
                <div>
                  <strong>First message</strong>
                  <p>The one idea worth their time, in your own words.</p>
                </div>
                <span className="home-state next">Next</span>
              </li>
              <li className="home-wait">
                <Clock size={13} /> Wait 4 days
              </li>
              <li>
                <span className="home-dot">
                  <Send size={16} />
                </span>
                <div>
                  <strong>Follow-up</strong>
                  <p>One polite reminder, then the sequence ends.</p>
                </div>
                <span className="home-state">Planned</span>
              </li>
            </ol>
          </div>
        </section>

        <section className="home-section">
          <div className="eyebrow">THE PROBLEM</div>
          <h2>Doing LinkedIn outreach by hand does not scale.</h2>
          <div className="home-problems">
            {homeProblems.map(({ title, text }) => (
              <article key={title}>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="home-section" id="how">
          <div className="eyebrow">HOW IT WORKS</div>
          <h2>Running in three steps.</h2>
          <div className="home-steps">
            {homeSteps.map(({ icon: Icon, title, text }, i) => (
              <article key={title}>
                <span className="home-step-number">{i + 1}</span>
                <Icon size={20} />
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="home-section" id="features">
          <div className="eyebrow">FEATURES</div>
          <h2>Everything a campaign needs, and nothing it does not.</h2>
          <div className="home-features">
            {homeFeatures.map(({ icon: Icon, title, text }) => (
              <article key={title}>
                <span className="home-dot">
                  <Icon size={18} />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="home-section home-safe" id="safety">
          <div className="eyebrow">BUILT TO PROTECT YOUR ACCOUNT</div>
          <h2>Your LinkedIn account is the asset. Campaign treats it that way.</h2>
          <div className="home-safeguards">
            {homeSafeguards.map(({ icon: Icon, title, text }) => (
              <article key={title}>
                <Icon size={20} />
                <div>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="home-section" id="faq">
          <div className="eyebrow">FAQ</div>
          <h2>Questions, answered.</h2>
          <div className="home-faq">
            {homeFaq.map(({ q, a }) => (
              <details key={q}>
                <summary>{q}</summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="home-cta">
          <h2>Ready when your list is.</h2>
          <button className="btn primary" onClick={onSignIn}>
            Sign in to Campaign <ArrowRight size={16} />
          </button>
        </section>
      </main>

      <footer className="home-footer">
        <span>
          Campaign by Gershon.AI. Built for considered, one-to-one LinkedIn outreach, not for spam.
        </span>
        <a href="https://www.gershonconsulting.com" target="_blank" rel="noreferrer">
          Gershon Consulting
        </a>
      </footer>
    </div>
  );
}
