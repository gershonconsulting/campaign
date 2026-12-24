import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, SlidersHorizontal } from 'lucide-react';
import { engineActivity, engineInbox, engineLive, type Reply } from './store';
import {
  campaignNote,
  engineLine,
  percent,
  settled,
  title,
  totals,
  withEngine,
  workingDays,
  type EngineActivity,
  type EngineLive,
  type LiveSender,
} from './live';
import type { Data } from './model';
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

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '—';

/** Reporting data with the engine's real history merged in. */
export function useReporting(data: Data) {
  const [engine, setEngine] = useState<EngineActivity | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    let on = true;
    engineActivity()
      .then((r) => on && setEngine(r))
      .catch((e) => on && setError((e as Error).message));
    return () => {
      on = false;
    };
  }, []);
  const merged = useMemo(() => (engine ? withEngine(data, engine) : data), [data, engine]);
  return { data: merged, engine, error };
}

export function LiveCampaigns({ stopped }: { stopped: boolean }) {
  const { live, error, reload } = useEngineLive();
  if (live === null && !error) return null;
  if (error)
    return (
      <div className="notice" role="alert">
        Live campaigns could not be loaded: {error}
      </div>
    );
  if (!live) return <div className="notice subtle">Loading live campaigns…</div>;
  const t = totals(live);
  return (
    <Panel className="table-panel live-panel">
      <div className="table-toolbar">
        <span>
          <strong>Live on LinkedIn</strong>
          <small className="muted">
            {' '}
            · {live.campaigns.length} campaigns · {t.messages} messages · {t.invites} invitations
            sent
          </small>
        </span>
        <span className="row">
          <Badge tone={live.engine?.sending_enabled && !stopped ? 'connected' : 'paused'}>
            {engineLine(live, stopped)}
          </Badge>
          <Button onClick={reload}>
            <RefreshCw size={15} />
            Refresh
          </Button>
        </span>
      </div>
      <div className="table-wrap">
        <table className="campaign-table">
          <thead>
            <tr>
              <th>Campaign</th>
              <th>Status</th>
              <th>Progress</th>
              <th>Invitations</th>
              <th>Messages</th>
              <th>Replies</th>
              <th>Started</th>
            </tr>
          </thead>
          <tbody>
            {live.campaigns.map((c) => (
              <tr key={c.id}>
                <td>
                  <strong>{c.name}</strong>
                  <small>{campaignNote(c)}</small>
                </td>
                <td>
                  <Badge>{title(c.status)}</Badge>
                </td>
                <td>
                  <div className="progress">
                    <i style={{ width: `${percent(c)}%` }} />
                  </div>
                  <small>
                    {settled(c)} / {c.contacts} prospects
                  </small>
                </td>
                <td>
                  <strong>{c.invites_sent}</strong>
                </td>
                <td>
                  <strong>{c.messages_sent}</strong>
                </td>
                <td>
                  <strong>{c.replied}</strong>
                </td>
                <td>{when(c.started_at)}</td>
              </tr>
            ))}
            {!live.campaigns.length && (
              <tr>
                <td colSpan={7}>No campaign has been loaded on the sending engine yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <small className="muted live-foot">
        Read from the sending engine at {when(live.generated_at)}. Replies are checked every few
        minutes.
      </small>
    </Panel>
  );
}

export function LiveSenders({
  stopped,
  onAdjust,
}: {
  stopped: boolean;
  onAdjust: (s: LiveSender) => void;
}) {
  const { live, error } = useEngineLive();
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
            <Badge tone={s.status === 'active' ? 'connected' : 'paused'}>{title(s.status)}</Badge>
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

/** Replies the engine found on LinkedIn. Answering happens in LinkedIn. */
export function LiveInbox() {
  const [replies, setReplies] = useState<Reply[] | null | undefined>(undefined),
    [error, setError] = useState('');
  useEffect(() => {
    let on = true;
    engineInbox()
      .then((r) => on && setReplies(r))
      .catch((e) => on && (setReplies(null), setError((e as Error).message)));
    return () => {
      on = false;
    };
  }, []);
  if (error)
    return (
      <div className="notice" role="alert">
        Replies could not be loaded: {error}
      </div>
    );
  if (replies === null) return null;
  if (!replies) return <div className="notice subtle">Loading replies…</div>;
  return (
    <Panel className="table-panel live-panel">
      <div className="table-toolbar">
        <strong>Replies from LinkedIn</strong>
        <small className="muted">{replies.length} received</small>
      </div>
      <div className="table-wrap">
        <table className="campaign-table">
          <thead>
            <tr>
              <th>Prospect</th>
              <th>Reply</th>
              <th>Campaign</th>
              <th>Received</th>
            </tr>
          </thead>
          <tbody>
            {replies.map((r) => (
              <tr key={r.id}>
                <td>
                  <a href={r.profile} target="_blank" rel="noreferrer">
                    <strong>{r.name}</strong>
                  </a>
                  <small>{r.company}</small>
                </td>
                <td style={{ whiteSpace: 'pre-wrap' }}>{r.text}</td>
                <td>{r.campaign}</td>
                <td>{when(r.at)}</td>
              </tr>
            ))}
            {!replies.length && (
              <tr>
                <td colSpan={4}>No replies yet. They appear here within minutes.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
