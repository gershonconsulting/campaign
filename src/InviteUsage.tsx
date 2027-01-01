import { useEffect, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { DayColumns, Dial, Rated } from './Graphs';
import {
  type InviteUsage,
  type LinkedInPlan,
  maximum,
  PERIODS,
  type Period,
  PLAN_LABEL,
  planOf,
  settingLine,
  share,
} from './inviteUsage';
import type { Data } from './model';
import { roomTone, TARGET } from './tone';
import { adminInviteUsage, inviteUsage } from './store';
import { Button, Panel, Select } from './ui';

const n = (v: number) => v.toLocaleString();
const moment = (v: string, timeZone: string) =>
  new Date(v).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  });
const ESTIMATE =
  'LinkedIn does not publish its limits: the maximums are estimates for this type of subscription, and a month counts as four weeks. Only invitations sent by Campaign are counted.';

function useUsage(load: () => Promise<InviteUsage[] | null>) {
  const [rows, setRows] = useState<InviteUsage[] | null>(null),
    [error, setError] = useState('');
  const reload = () =>
    load().then(
      (r) => (setRows(r), setError('')),
      (e) => setError((e as Error).message),
    );
  useEffect(() => void reload(), []);
  return { rows, error, reload };
}
function Failed({ error, retry }: { error: string; retry: () => void }) {
  return (
    <div className="notice row spread" role="alert">
      <span>Invitations could not be read: {error}</span>
      <Button onClick={retry}>Try again</Button>
    </div>
  );
}
const ROOM_LABEL = { good: 'Well used', near: 'Partly used', bad: 'Mostly unused', none: '' };
function UsageGraphs({ u, max }: { u: InviteUsage; max: Record<Period, number> }) {
  const [period, setPeriod] = useState<Period>('week');
  const days = u.days?.slice(period === 'month' ? -30 : -7);
  return (
    <>
      <div className="dials">
        {PERIODS.map(({ key, label }) => (
          <Dial
            key={key}
            label={label}
            percent={(u[key] / max[key]) * 100}
            text={share(u[key], max[key])}
            target={TARGET.room}
            tone={roomTone(u[key], max[key])}
            detail={`${n(u[key])} of about ${n(max[key])}`}
            more={
              u[key] > max[key]
                ? `${n(u[key] - max[key])} over the maximum`
                : `Room for about ${n(max[key] - u[key])} more`
            }
            verdict={
              u[key] > max[key] ? 'Over the maximum' : ROOM_LABEL[roomTone(u[key], max[key])]
            }
            selected={period === key}
            onSelect={() => setPeriod(key)}
          />
        ))}
      </div>
      {days && (
        <DayColumns
          key={period}
          days={days}
          max={max.today}
          limit={u.limit}
          toneOf={(v) => roomTone(v, max.today)}
        />
      )}
    </>
  );
}

/** Dashboard: the workspace's own LinkedIn accounts. */
export function InvitationUsage({
  data,
  change,
  notify,
}: {
  data: Data;
  change: (fn: (d: Data) => Data) => void;
  notify: (s: string) => void;
}) {
  const { rows, error, reload } = useUsage(inviteUsage);
  if (error) return <Failed error={error} retry={reload} />;
  if (!rows) return null;
  const choose = (id: string, plan: string) => {
    change((d) => ({
      ...d,
      settings: {
        ...d.settings,
        linkedinPlans: { ...d.settings.linkedinPlans, [id]: plan as LinkedInPlan },
      },
    }));
    notify('LinkedIn subscription saved.');
  };
  return (
    <Panel
      title="Invitations: reached and maximum"
      action={
        <a className="btn" href="#settings/linkedin">
          <SlidersHorizontal size={15} />
          {rows.length ? 'Change daily limit' : 'Connect LinkedIn'}
        </a>
      }
    >
      {!rows.length && (
        <p className="muted">Connect your LinkedIn account to see how many you can send.</p>
      )}
      {rows.map((u) => {
        const plan = planOf(u, data.settings.linkedinPlans?.[u.id]),
          max = maximum(plan);
        return (
          <div className="usage" key={u.id}>
            <div className="row spread">
              <strong>{u.label}</strong>
              <div className="row">
                <small>LinkedIn subscription</small>
                <Select
                  label={`LinkedIn subscription of ${u.label}`}
                  value={plan || ''}
                  onChange={(v) => v && choose(u.id, v)}
                  options={[
                    ...(plan ? [] : [{ value: '', label: 'Choose…' }]),
                    ...Object.entries(PLAN_LABEL).map(([value, label]) => ({ value, label })),
                  ]}
                />
              </div>
            </div>
            <UsageGraphs u={u} max={max} />
            {(u.hold_until || u.refused_at) && (
              <div className="notice">
                {u.hold_until &&
                  `Invitations are on hold until ${moment(u.hold_until, u.timezone)}. `}
                {u.refused_at &&
                  `LinkedIn last answered “limit reached” on ${moment(u.refused_at, u.timezone)}, so the real room can be lower than shown.`}
              </div>
            )}
            <p className="muted">{settingLine(u, plan)}</p>
          </div>
        );
      })}
      {!!rows.length && <small className="hint">{ESTIMATE}</small>}
    </Panel>
  );
}

/** Admin: every connected LinkedIn account of the platform. */
export function AdminInvitationUsage() {
  const { rows, error, reload } = useUsage(adminInviteUsage);
  if (error) return <Failed error={error} retry={reload} />;
  if (!rows?.length) return null;
  return (
    <Panel
      title="Invitations: used and maximum"
      className="admin-panel"
      action={
        <div className="row">
          <a className="btn" href="#settings/linkedin">
            <SlidersHorizontal size={15} />
            Change my daily limit
          </a>
          <Button onClick={reload}>Refresh</Button>
        </div>
      }
    >
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>LinkedIn account</th>
              <th>Subscription</th>
              {PERIODS.map((p) => (
                <th className="num" key={p.key}>
                  {p.label}
                </th>
              ))}
              <th className="num">Daily limit</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => {
              const plan = planOf(u),
                max = maximum(plan);
              return (
                <tr key={u.id}>
                  <td>
                    <strong>{u.label}</strong>
                    <small>{u.account}</small>
                  </td>
                  <td>{plan ? PLAN_LABEL[plan] : 'Not known yet'}</td>
                  {PERIODS.map(({ key }) => (
                    <td className="num" key={key}>
                      <Rated
                        text={share(u[key], max[key])}
                        tone={roomTone(u[key], max[key])}
                        target={TARGET.room}
                      />
                      <small>
                        {n(u[key])} of about {n(max[key])}
                      </small>
                    </td>
                  ))}
                  <td className="num">
                    {u.limit}
                    {u.hold_until && (
                      <small>On hold until {moment(u.hold_until, u.timezone)}</small>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <small className="hint">{ESTIMATE}</small>
    </Panel>
  );
}
