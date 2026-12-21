import {
  Check,
  Clock,
  FileSpreadsheet,
  GitBranch,
  ListFilter,
  MessageSquare,
  Radio,
  Send,
  UserPlus,
} from 'lucide-react';
import { useEffect } from 'react';
import './home.css';

const radar = 'https://radar.gershon.ai/';
const signIn = '/sign-in';
const support = 'mailto:support@gershonconsulting.com';

const features = [
  {
    icon: ListFilter,
    title: 'Start with the right prospects',
    copy: 'Prepare a draft audience from your Radar account, a Sales Navigator search or a CSV file.',
  },
  {
    icon: GitBranch,
    title: 'Design conditional sequences',
    copy: 'Plan LinkedIn connection requests, wait periods and follow-ups around whether someone accepts.',
  },
  {
    icon: MessageSquare,
    title: 'Preview personalized messages',
    copy: 'Write your own copy, use prospect details such as first name and company, and preview the result before launch.',
  },
];

function Brand() {
  return (
    <a className="brand" href="/" aria-label="Campaign by Gershon.AI home">
      <span className="brand-mark">
        <Send size={17} aria-hidden="true" />
      </span>
      <span>
        Campaign<small>BY GERSHON.AI</small>
      </span>
    </a>
  );
}

function Workflow() {
  return (
    <figure className="home-workflow">
      <figcaption>
        <GitBranch size={18} aria-hidden="true" /> Example sequence
      </figcaption>
      <div className="home-flow">
        <div className="home-step">
          <UserPlus size={17} aria-hidden="true" /> Plan a connection request
        </div>
        <div className="home-step home-decision">
          <GitBranch size={17} aria-hidden="true" /> Invitation accepted in time?
        </div>
        <div className="home-branches">
          <div className="home-branch">
            <span className="home-outcome accepted">
              <Check size={14} aria-hidden="true" /> Accepted
            </span>
            <strong>Follow up with a message</strong>
          </div>
          <div className="home-branch">
            <span className="home-outcome">
              <Clock size={14} aria-hidden="true" /> Timed out
            </span>
            <strong>End the sequence</strong>
          </div>
        </div>
      </div>
    </figure>
  );
}

export default function Home() {
  useEffect(() => {
    document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);

  return (
    <div className="home">
      <a className="home-skip" href="#campaign-main">
        Skip to content
      </a>
      <header className="home-header">
        <div className="home-container home-nav">
          <Brand />
          <nav aria-label="Main navigation">
            <a href="#campaign-features">Features</a>
            <a href="#campaign-ecosystem">Ecosystem</a>
            <a href={signIn}>Sign in</a>
            <a href="#campaign-access" className="btn primary">
              Get started
            </a>
          </nav>
        </div>
      </header>

      <main id="campaign-main" tabIndex={-1}>
        <section className="home-hero" aria-labelledby="campaign-title">
          <div className="home-container home-hero-grid">
            <div className="home-intro">
              <p className="home-kicker">Results as a Service</p>
              <h1 id="campaign-title">
                Turn connections into <span>business opportunities.</span>
              </h1>
              <p className="home-lead">
                Build personalized LinkedIn outreach plans that help your team start conversations
                and identify qualified opportunities.
              </p>
              <div className="home-actions">
                <a className="btn primary" href="#campaign-access">
                  Get started
                </a>
                <a className="btn" href={signIn}>
                  Sign in
                </a>
              </div>
              <p className="home-note">
                Draft preparation is available to workspace members. Live sending is pending.
              </p>
            </div>
            <Workflow />
          </div>
        </section>

        <section
          className="home-container home-section"
          id="campaign-features"
          aria-labelledby="campaign-features-title"
        >
          <h2 id="campaign-features-title">Build the outreach plan before you send.</h2>
          <div className="home-features">
            {features.map(({ icon: Icon, title, copy }) => (
              <article key={title}>
                <span className="home-icon">
                  <Icon size={22} aria-hidden="true" />
                </span>
                <h3>{title}</h3>
                <p>{copy}</p>
              </article>
            ))}
          </div>
        </section>

        <section
          className="home-ecosystem"
          id="campaign-ecosystem"
          aria-labelledby="campaign-ecosystem-title"
        >
          <div className="home-container home-section">
            <h2 id="campaign-ecosystem-title">From prospect discovery to outreach.</h2>
            <ol className="home-ecosystem-grid">
              <li>
                <Radio size={23} aria-hidden="true" />
                <div>
                  <h3>
                    <a href={radar}>Radar</a>
                  </h3>
                  <p>Find and grade LinkedIn prospects through people who can introduce you.</p>
                </div>
              </li>
              <li>
                <Send size={23} aria-hidden="true" />
                <div>
                  <h3>Campaign</h3>
                  <p>
                    Bring prospects from your Radar account into a draft and tailor the sequence to
                    that audience.
                  </p>
                </div>
              </li>
              <li>
                <FileSpreadsheet size={23} aria-hidden="true" />
                <div>
                  <h3>Your CRM</h3>
                  <p>Export Campaign contacts to CSV for a manual handoff to your CRM.</p>
                </div>
              </li>
            </ol>
          </div>
        </section>

        <section
          className="home-container home-section"
          id="campaign-access"
          aria-labelledby="campaign-access-title"
        >
          <div className="home-access">
            <div>
              <h2 id="campaign-access-title">Get started with Campaign.</h2>
              <p>Ask about workspace access or sign in with an existing account.</p>
            </div>
            <div className="home-actions">
              <a className="btn primary" href={`${support}?subject=Campaign%20workspace%20access`}>
                Request access
              </a>
              <a className="btn" href={signIn}>
                Sign in
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="home-footer">
        <div className="home-container home-nav">
          <Brand />
          <nav aria-label="Footer navigation">
            <a href={radar}>Radar</a>
            <a href={signIn}>Sign in</a>
            <a href={support}>Support</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
