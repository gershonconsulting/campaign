import { useState } from 'react';
import { Copy, Archive, RefreshCw, ExternalLink, SlidersHorizontal } from 'lucide-react';
import {
  type Data,
  type Campaign,
  type Sender,
  type Person,
  uid,
  stepLabels,
  safeLimits,
  maxLimits,
} from './model';
import { isLocal, invited } from './store';
import { Button, Badge, Avatar, Field, Select, SearchBox, Empty, Modal, Panel } from './ui';
import { bookingLinks, senderBooking } from './booking';
import { BookingLinks } from './BookingLinks';
import { ConnectLinkedIn, LiveSenders, useLinkedInConnect } from './LiveEngine';

export type Change = (fn: (d: Data) => Data) => void;
export const date = (v: string) =>
  v ? new Date(v).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—';
export const full = (p?: Person) =>
  p ? `${p.firstName} ${p.lastName}`.trim() || 'Unnamed prospect' : 'Unknown prospect';

export type StopPeople = (
  campaignId: string,
  personIds: string[],
  everywhere: boolean,
) => Promise<boolean>;
export type Props = {
  data: Data;
  change: Change;
  navigate: (p: string) => void;
  notify: (s: string) => void;
};
/** Hours, account and limits of one campaign. */
export function CampaignSettings({
  campaign,
  data,
  onUpdate,
  onDuplicate,
  onArchive,
}: {
  campaign: Campaign;
  data: Data;
  onUpdate: (c: Campaign) => void;
  onDuplicate: () => void;
  onArchive: () => void;
}) {
  const [c, setC] = useState(campaign),
    [saved, setSaved] = useState(false);
  const patch = (v: Partial<Campaign>) => {
    setC({ ...c, ...v });
    setSaved(false);
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onUpdate(c);
        setSaved(true);
      }}
    >
      <div className="settings-layout">
        <Panel title="Campaign details">
          <Field label="Campaign name">
            <input required value={c.name} onChange={(e) => patch({ name: e.target.value })} />
          </Field>
          <Field label="LinkedIn sender">
            <Select
              value={c.senderId}
              onChange={(v) => patch({ senderId: v })}
              options={[
                { value: '', label: 'Select a sender' },
                ...data.senders
                  .filter((s) => s.clientId === c.clientId)
                  .map((s) => ({ value: s.id, label: s.name })),
              ]}
            />
          </Field>
          <Field
            label="Booking link"
            hint={
              c.startedAt
                ? 'Messages already prepared keep the link they had when the campaign started.'
                : 'Used where a message has the booking link. Links are added in Settings, under LinkedIn account.'
            }
          >
            <Select
              value={c.bookingId || ''}
              onChange={(v) => patch({ bookingId: v || undefined })}
              options={[
                {
                  value: '',
                  label: senderBooking(
                    data,
                    data.senders.find((s) => s.id === c.senderId),
                  )?.url
                    ? 'The sender’s own link'
                    : 'The sender’s own link (none yet)',
                },
                ...bookingLinks(data).map((b) => ({ value: b.id, label: `${b.name}: ${b.url}` })),
                ...(c.bookingId && !bookingLinks(data).some((b) => b.id === c.bookingId)
                  ? [{ value: c.bookingId, label: 'Removed link: choose another' }]
                  : []),
              ]}
            />
          </Field>
          <Field label="Daily invitation cap" hint="Shared sender limits still apply.">
            <input
              required
              type="number"
              min="1"
              max="40"
              value={c.dailyCap}
              onChange={(e) => patch({ dailyCap: Number(e.target.value) })}
            />
          </Field>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={c.priority}
              onChange={(e) => patch({ priority: e.target.checked })}
            />
            Prioritize this campaign
          </label>
        </Panel>
        <Panel title="Sending schedule">
          <Field label="Timezone">
            <Select
              value={c.timezone}
              onChange={(v) => patch({ timezone: v })}
              options={[
                'Europe/Paris',
                'Europe/London',
                'America/New_York',
                'America/La_Paz',
                'Asia/Singapore',
                'UTC',
              ].map((v) => ({ value: v, label: v }))}
            />
          </Field>
          <div className="form-grid">
            <Field label="Start time">
              <input
                required
                type="number"
                min="0"
                max="23"
                value={c.workStart}
                onChange={(e) => patch({ workStart: Number(e.target.value) })}
              />
            </Field>
            <Field label="End time">
              <input
                required
                type="number"
                min={c.workStart + 1}
                max="24"
                value={c.workEnd}
                onChange={(e) => patch({ workEnd: Number(e.target.value) })}
              />
            </Field>
          </div>
          <Field label="Active days">
            <div className="day-picker">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((v, i) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={c.workDays.includes(i)}
                  className={c.workDays.includes(i) ? 'active' : ''}
                  onClick={() =>
                    patch({
                      workDays: c.workDays.includes(i)
                        ? c.workDays.filter((d) => d !== i)
                        : [...c.workDays, i],
                    })
                  }
                >
                  {v}
                </button>
              ))}
            </div>
          </Field>
          <div className="form-grid">
            <Field label="Start date (optional)">
              <input
                type="datetime-local"
                value={c.startAt}
                onChange={(e) => patch({ startAt: e.target.value })}
              />
            </Field>
            <Field label="End date (optional)">
              <input
                type="datetime-local"
                value={c.endAt}
                onChange={(e) => patch({ endAt: e.target.value })}
              />
            </Field>
          </div>
        </Panel>
      </div>
      <div className="row spread settings-actions">
        <div className="row">
          <Button onClick={onDuplicate}>
            <Copy size={16} />
            Duplicate campaign
          </Button>
          <Button onClick={onArchive}>
            <Archive size={16} />
            Archive
          </Button>
        </div>
        <div className="row">
          {saved && <span className="success-text">Saved</span>}
          <Button type="submit" primary>
            Save settings
          </Button>
        </div>
      </div>
    </form>
  );
}
/** The prospects of one campaign. There is no page of all contacts (Olivier, 2026-12-25). */
export function Contacts({
  data,
  change,
  notify,
  campaignId,
  onStopPeople,
}: Props & { campaignId: string; onStopPeople: StopPeople }) {
  const [search, setSearch] = useState(''),
    [status, setStatus] = useState(''),
    [selected, setSelected] = useState<string[]>([]);
  const list = data.enrollments
    .filter((e) => e.campaignId === campaignId && (!status || e.state === status))
    .filter((e) => {
      const p = data.people.find((p) => p.id === e.personId);
      return p && `${full(p)} ${p.company} ${p.title}`.toLowerCase().includes(search.toLowerCase());
    });
  const [stopping, setStopping] = useState(false);
  /** The engine first: the app only says "stopped" when nothing more can go out. */
  const stop = async (everywhere: boolean) => {
    setStopping(true);
    const people = data.enrollments.filter((e) => selected.includes(e.id)).map((e) => e.personId);
    const done = await onStopPeople(campaignId, [...new Set(people)], everywhere);
    setStopping(false);
    return done;
  };
  const blacklist = async () => {
    if (!(await stop(true))) return;
    change((d) => {
      const target = d.enrollments.filter((e) => selected.includes(e.id));
      return {
        ...d,
        blacklist: [
          ...d.blacklist,
          ...target.map((e) => ({
            id: uid(),
            clientId: d.campaigns.find((c) => c.id === e.campaignId)!.clientId,
            kind: 'profile',
            value: d.people.find((p) => p.id === e.personId)!.linkedinUrl,
          })),
        ],
        enrollments: d.enrollments.map((e) =>
          target.some((t) => t.personId === e.personId)
            ? { ...e, state: 'skipped', skipReason: 'Blacklisted', nextAt: '' }
            : e,
        ),
      };
    });
    setSelected([]);
    notify('Selected prospects blacklisted. Their sequences are stopped.');
  };
  return (
    <>
      <Panel className="table-panel">
        <div className="table-toolbar">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder="Search name, company, or title…"
          />
          <div className="row">
            <Select
              label="Filter prospect status"
              value={status}
              onChange={setStatus}
              options={[
                { value: '', label: 'All statuses' },
                ...[
                  'queued',
                  'invited',
                  'connected',
                  'messaged',
                  'replied',
                  'finished',
                  'skipped',
                ].map((v) => ({ value: v, label: v })),
              ]}
            />
          </div>
        </div>
        {selected.length > 0 && (
          <div className="bulk-bar">
            <strong>{selected.length} selected</strong>
            <Button onClick={blacklist} disabled={stopping}>
              Blacklist & stop
            </Button>
            <Button
              disabled={stopping}
              onClick={async () => {
                if (!(await stop(false))) return;
                change((d) => ({
                  ...d,
                  enrollments: d.enrollments.map((e) =>
                    selected.includes(e.id) ? { ...e, state: 'finished', nextAt: '' } : e,
                  ),
                }));
                setSelected([]);
                notify('Sequences stopped.');
              }}
            >
              Stop sequences
            </Button>
            <Button onClick={() => setSelected([])}>Clear</Button>
          </div>
        )}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>
                  <input
                    aria-label="Select all visible prospects"
                    type="checkbox"
                    checked={!!list.length && list.every((e) => selected.includes(e.id))}
                    onChange={(e) => setSelected(e.target.checked ? list.map((e) => e.id) : [])}
                  />
                </th>
                <th>Prospect</th>
                <th>Company</th>
                <th>Status</th>
                <th>Next step</th>
                <th>Grade</th>
              </tr>
            </thead>
            <tbody>
              {list.map((e) => {
                const p = data.people.find((p) => p.id === e.personId)!,
                  c = data.campaigns.find((c) => c.id === e.campaignId);
                return (
                  <tr key={e.id}>
                    <td>
                      <input
                        aria-label={`Select ${full(p)}`}
                        type="checkbox"
                        checked={selected.includes(e.id)}
                        onChange={(ev) =>
                          setSelected(
                            ev.target.checked
                              ? [...selected, e.id]
                              : selected.filter((x) => x !== e.id),
                          )
                        }
                      />
                    </td>
                    <td>
                      <div className="person-cell">
                        <Avatar name={full(p)} small />
                        <span>
                          <a href={p.linkedinUrl} target="_blank" rel="noreferrer">
                            {full(p)} <ExternalLink size={12} />
                          </a>
                          <small>{p.title || 'No title'}</small>
                        </span>
                      </div>
                    </td>
                    <td>{p.company || '—'}</td>
                    <td>
                      <Badge>{e.state}</Badge>
                      {e.skipReason && <small>{e.skipReason}</small>}
                    </td>
                    <td>
                      {['finished', 'skipped', 'replied'].includes(e.state)
                        ? '—'
                        : stepLabels[c?.steps[e.step]?.type || 'end']}
                      <small>
                        {e.nextAt && !['finished', 'skipped', 'replied'].includes(e.state)
                          ? date(e.nextAt)
                          : ''}
                      </small>
                    </td>
                    <td>{p.grade ? <Badge tone="grade">{p.grade}</Badge> : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!list.length && (
          <Empty
            title="No prospects found"
            description="Add prospects to a campaign, or adjust your filters."
          />
        )}
        <div className="table-bottom">{list.length} prospects</div>
      </Panel>
    </>
  );
}
export function Senders({ data, change, notify }: Props) {
  const [editing, setEditing] = useState<Sender | null>(null),
    { live, error, step, busy, connect } = useLinkedInConnect(data, notify);
  return (
    <>
      <div className="row spread section-intro">
        <p className="muted">Your LinkedIn account, its working hours, and its daily limits.</p>
        <ConnectLinkedIn step={step} busy={busy} connect={connect} />
      </div>
      <LiveSenders
        live={live}
        error={error}
        stopped={data.settings.killSwitch}
        onAdjust={(live) => {
          const own = data.senders.find((s) => s.id === live.id);
          if (!own) return notify('Reconnect this LinkedIn account to change its limits.');
          setEditing({
            ...own,
            limits: { ...own.limits, invite: live.invite_limit, message: live.message_limit },
          });
        }}
      />
      {!data.senders.length && (
        <Empty
          title="No sender assigned"
          description="Connect your LinkedIn account to assign a sender to your campaign."
        />
      )}
      <BookingLinks data={data} change={change} notify={notify} />
      {isLocal && (
        <div className="sender-grid">
          {data.senders.map((s) => (
            <Panel key={s.id}>
              <div className="row spread">
                <div className="row">
                  <Avatar name={s.name} />
                  <span>
                    <h3>{s.name}</h3>
                    <small>{s.accountType}</small>
                  </span>
                </div>
                <Badge>{s.status}</Badge>
              </div>
              <div className="sender-limits">
                {Object.entries(s.limits).map(([key, value]) => (
                  <div key={key}>
                    <span>{stepLabels[key as keyof typeof stepLabels]}</span>
                    <strong>
                      {value}
                      <small>/day</small>
                    </strong>
                  </div>
                ))}
              </div>
              <div className="row spread">
                <small>{s.timezone}</small>
                <Button onClick={() => setEditing(structuredClone(s))}>
                  <SlidersHorizontal size={15} />
                  Adjust limits
                </Button>
              </div>
            </Panel>
          ))}
        </div>
      )}
      {editing && (
        <Modal title={`${editing.name} · Daily limits`} onClose={() => setEditing(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              change((d) => ({
                ...d,
                senders: d.senders.map((s) => (s.id === editing.id ? editing : s)),
              }));
              setEditing(null);
              notify('Daily limits saved.');
            }}
          >
            <div className="modal-body">
              <p className="muted">
                These limits are shared across the sender’s campaigns. A daily limit does not
                guarantee protection from account restrictions.
              </p>
              {Object.entries(editing.limits)
                .filter(([key]) => ['invite', 'message'].includes(key))
                .map(([key, value]) => (
                  <div className="limit-field" key={key}>
                    <div className="row spread">
                      <strong>{stepLabels[key as keyof typeof stepLabels]}</strong>
                      <Badge tone={value <= safeLimits[key] ? 'connected' : 'paused'}>
                        {value}/day
                      </Badge>
                    </div>
                    <input
                      aria-label={stepLabels[key as keyof typeof stepLabels]}
                      type="range"
                      min="1"
                      max={maxLimits[key]}
                      value={value}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          limits: { ...editing.limits, [key]: Number(e.target.value) },
                        })
                      }
                    />
                    <div className="row spread">
                      <small>Conservative default: {safeLimits[key]}</small>
                      <small>Maximum: {maxLimits[key]}</small>
                    </div>
                  </div>
                ))}
              <Button
                onClick={() =>
                  setEditing({
                    ...editing,
                    limits: {
                      ...editing.limits,
                      invite: safeLimits.invite,
                      message: safeLimits.message,
                    },
                  })
                }
              >
                <RefreshCw size={15} />
                Reset to conservative limits
              </Button>
            </div>
            <div className="modal-foot">
              <Button onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" primary>
                Save limits
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
