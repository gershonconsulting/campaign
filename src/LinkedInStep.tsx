import { Check } from 'lucide-react';
import { ConnectLinkedIn, type useLinkedInConnect } from './LiveEngine';
import { isLocal } from './store';
import { Panel } from './ui';

// LinkedIn's sign-in always returns to #senders (Settings). Someone who left from
// onboarding goes back there: this tab remembers it.
const returnKey = 'campaign:back-to-onboarding';
export function backToOnboarding(): boolean {
  const back = sessionStorage.getItem(returnKey) === '1';
  sessionStorage.removeItem(returnKey);
  return back && location.hash === '#senders';
}

/** The onboarding step. A connected account only shows as done. */
export function LinkedInStep({
  linkedIn: { live, error, loading, step, busy, connect },
  connected,
}: {
  linkedIn: ReturnType<typeof useLinkedInConnect>;
  connected: boolean;
}) {
  return (
    <Panel className="radar-step">
      {isLocal ? (
        <p>Sign in to connect LinkedIn.</p>
      ) : loading ? (
        <p role="status">Checking your LinkedIn account…</p>
      ) : error ? (
        <p className="material-error" role="alert">
          Your LinkedIn account could not be checked: {error}
        </p>
      ) : connected ? (
        <>
          <h3>
            <Check size={20} /> LinkedIn is connected
          </h3>
          <p>{live?.senders.map((s) => s.label).join(', ')}</p>
        </>
      ) : (
        <>
          <h3>
            {step === 'reconnect'
              ? 'LinkedIn needs you to sign in again'
              : 'LinkedIn is not connected yet'}
          </h3>
          <p>Nothing is sent until you start a campaign.</p>
          <div className="row">
            <ConnectLinkedIn
              step={step}
              busy={busy}
              connect={() => {
                sessionStorage.setItem(returnKey, '1');
                void connect();
              }}
            />
          </div>
        </>
      )}
    </Panel>
  );
}
