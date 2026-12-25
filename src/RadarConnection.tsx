import { useEffect, useState } from 'react';
import { Check, ExternalLink, RefreshCw } from 'lucide-react';
import { type RadarStatus, isLocal, radarStatus } from './store';
import { Button, Panel } from './ui';

/** Is Radar connected, and what is in it. Shown in onboarding and in Settings. */
export function RadarConnection() {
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
