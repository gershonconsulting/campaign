import { useEffect, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { engineLive } from './store';
import {
  engineLine,
  sessionLost,
  title,
  workingDays,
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
