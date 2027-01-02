import { useEffect, useState } from 'react';
import { Plus, RefreshCw, SlidersHorizontal } from 'lucide-react';
import type { Data } from './model';
import { engineLive, providerAction } from './store';
import {
  connectStep,
  engineLine,
  sessionLost,
  title,
  workingDays,
  type ConnectStep,
  type EngineLive,
  type LiveSender,
} from './live';
import { Avatar, Badge, Button, Panel } from './ui';

/** Loads the real engine state for the signed-in workspace. `null` = not
 * available (local drafts), `undefined` = loading. */
export function useEngineLive() {
  const [live, setLive] = useState<EngineLive | null | undefined>(undefined),
    [error, setError] = useState(''),
    [tick, setTick] = useState(0);
  useEffect(() => {
    let on = true;
    engineLive()
      .then((r) => on && (setLive(r), setError('')))
      .catch((e) => on && (setLive(null), setError((e as Error).message)));
    const t = setInterval(() => setTick((x) => x + 1), 60_000);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [tick]);
  return { live, error, reload: () => setTick((x) => x + 1) };
}

/** Connects or reconnects the member's own LinkedIn account. Shared by Settings and
 * onboarding. LinkedIn's sign-in comes back to #senders, which opens Settings. */
export function useLinkedInConnect(data: Data, notify: (s: string) => void) {
  const { live, error, reload } = useEngineLive(),
    [busy, setBusy] = useState(false);
  // Unknown while loading: show nothing rather than a step that may not be needed.
  const step: ConnectStep =
    live === undefined
      ? 'connected'
      : live
        ? connectStep(live.senders)
        : data.senders.some((s) => s.providerId)
          ? 'connected'
          : 'connect';
  async function connect() {
    setBusy(true);
    try {
      const result = await providerAction('connect-sender', {});
      if (result.url) location.assign(result.url);
      else if (result.connected) {
        notify('Your LinkedIn account is already connected.');
        reload();
      }
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return { live, error, loading: live === undefined, step, busy, connect };
}

/** Nothing once an account is connected. */
export function ConnectLinkedIn({
  step,
  busy,
  connect,
}: {
  step: ConnectStep;
  busy: boolean;
  connect: () => void;
}) {
  if (step === 'connected') return null;
  return (
    <Button primary onClick={connect} disabled={busy}>
      {step === 'reconnect' ? <RefreshCw size={16} /> : <Plus size={16} />}
      {busy
        ? 'Connecting…'
        : step === 'reconnect'
          ? 'Reconnect LinkedIn account'
          : 'Connect LinkedIn account'}
    </Button>
  );
}

export function LiveSenders({
  live,
  error,
  stopped,
  onAdjust,
}: {
  live: EngineLive | null | undefined;
  error: string;
  stopped: boolean;
  onAdjust: (s: LiveSender) => void;
}) {
  if (live === null && !error) return null;
  if (error)
    return (
      <div className="notice" role="alert">
        Live senders could not be loaded: {error}
      </div>
    );
  if (!live) return <div className="notice subtle">Loading live senders…</div>;
  return (
    <div className="sender-grid">
      {live.senders.map((s) => (
        <Panel key={s.id}>
          <div className="row spread">
            <div className="row">
              <Avatar name={s.label} />
              <span>
                <h3>{s.label}</h3>
                <small>
                  {s.mode === 'live' ? 'Live sender' : 'Dry-run sender'} ·{' '}
                  {engineLine(live, stopped)}
                </small>
              </span>
            </div>
            <div className="row">
              {!sessionLost(s) && <Badge tone="connected">Connected</Badge>}
              {s.status !== 'active' && <Badge tone="paused">{title(s.status)}</Badge>}
            </div>
          </div>
          {s.paused_reason && <div className="notice">Paused: {s.paused_reason}</div>}
          <div className="sender-limits">
            <div>
              <span>Invitations today</span>
              <strong>
                {s.invites_today}
                <small> / {s.invite_limit} a day</small>
              </strong>
            </div>
            <div>
              <span>Messages today</span>
              <strong>
                {s.messages_today}
                <small> / {s.message_limit} a day</small>
              </strong>
            </div>
          </div>
          <div className="row spread">
            <small>
              {workingDays(s.working_days)} · {s.hours_start}–{s.hours_end} · {s.timezone}
            </small>
            <Button onClick={() => onAdjust(s)}>
              <SlidersHorizontal size={15} />
              Adjust limits
            </Button>
          </div>
        </Panel>
      ))}
    </div>
  );
}
