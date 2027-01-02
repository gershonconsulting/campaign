import { useEffect, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import {
  type Choices,
  type SignalLeads,
  type SignalsInfo,
  type Source,
  type Weight,
  addOwn,
  choose,
  signalGroups,
  signalName,
  statusLine,
} from './signals';
import { isLocal, markSignal, saveSignals, signalLeads, signalsInfo } from './store';
import { profileUrl, STATE_LABEL } from './results';
import { Badge, Button, Panel, SearchBox, Select } from './ui';

const weights = [
  { value: '0', label: 'Not used' },
  { value: '1', label: 'Good sign' },
  { value: '3', label: 'Strong sign' },
];

export function SignalsView({ notify }: { notify: (s: string) => void }) {
  const [info, setInfo] = useState<SignalsInfo | null>(null),
    [error, setError] = useState(''),
    [own, setOwn] = useState(''),
    [saved, setSaved] = useState(0);
  const load = () =>
    signalsInfo()
      .then(setInfo)
      .catch((e) => setError(`Your signals could not be read: ${e.message}`));
  useEffect(() => void load(), []);
  async function save(choices: Choices) {
    const before = info!;
    setInfo({ ...before, choices });
    try {
      await saveSignals(choices);
      setSaved((n) => n + 1);
      await load();
    } catch (e) {
      setInfo(before);
      notify(`Not saved: ${(e as Error).message}`);
    }
  }
  if (error)
    return (
      <div className="notice" role="alert">
        {error}
      </div>
    );
  if (!info) return <p role="status">Reading your signals…</p>;
  const { choices, counts, checks, lists } = info;
  const row = (id: string, name: string, hint: string, source: Source, mine = false) => (
    <li key={id}>
      <div>
        <strong>{name}</strong>
        {hint && <span>{hint}</span>}
        <small>
          {choices[id] && !isLocal
            ? statusLine(source, checks[id], lists)
            : { hand: 'You mark it', radar: 'Known from Radar', salesnav: 'Checked for you' }[
                source
              ]}
          {!!counts[id] && ` · ${counts[id].toLocaleString()} of your leads`}
        </small>
      </div>
      <span className="row">
        <Select
          label={name}
          value={String(choices[id]?.weight || 0)}
          onChange={(v) => save(choose(choices, id, Number(v) as Weight | 0))}
          options={mine ? weights.slice(1) : weights}
        />
        {mine && (
          <button
            className="icon-btn danger"
            aria-label={`Remove ${name}`}
            onClick={() => save(choose(choices, id, 0))}
          >
            <Trash2 size={16} />
          </button>
        )}
      </span>
    </li>
  );
  const mine = Object.entries(choices).filter(([id]) => id.startsWith('own:'));
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Signals</h1>
          <p>
            Choose what tells you that a lead is good now. Among leads who fit equally well, those
            with the strongest signals are contacted first.
          </p>
        </div>
      </div>
      {!Object.keys(choices).length && (
        <div className="notice">
          Nothing chosen yet. Pick the signals that matter in your business.
        </div>
      )}
      <div className="signal-groups">
        {signalGroups.map((g) => (
          <Panel key={g.title} title={g.title} className="signals">
            <ul>{g.signals.map((s) => row(s.id, s.name, s.hint, s.source))}</ul>
          </Panel>
        ))}
        <Panel title="Your own signals" className="signals">
          <ul>{mine.map(([id, c]) => row(id, c.name!, '', 'hand', true))}</ul>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const next = addOwn(choices, own, crypto.randomUUID().slice(0, 8));
              if (next === choices) return notify('This signal is already in the list.');
              setOwn('');
              void save(next);
            }}
          >
            <input
              aria-label="New signal"
              maxLength={80}
              value={own}
              placeholder="For example: uses a competitor"
              onChange={(e) => setOwn(e.target.value)}
            />
            <Button type="submit" disabled={!own.trim()}>
              <Plus size={16} />
              Add
            </Button>
          </form>
        </Panel>
      </div>
      {!isLocal && <Leads choices={choices} version={saved} onMarked={load} notify={notify} />}
    </>
  );
}

function Leads({
  choices,
  version,
  onMarked,
  notify,
}: {
  choices: Choices;
  version: number;
  onMarked: () => void;
  notify: (s: string) => void;
}) {
  const [signal, setSignal] = useState(''),
    [search, setSearch] = useState(''),
    [offset, setOffset] = useState(0),
    [marked, setMarked] = useState(0),
    [data, setData] = useState<SignalLeads | null>(null),
    [error, setError] = useState('');
  const only = choices[signal] ? signal : '';
  useEffect(() => {
    let on = true;
    const t = setTimeout(
      () =>
        signalLeads(only, search, offset)
          .then((r) => on && (setData(r), setError('')))
          .catch((e) => on && setError((e as Error).message)),
      search ? 300 : 0,
    );
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [only, search, offset, version, marked]);
  async function mark(id: string, s: string, on: boolean) {
    try {
      await markSignal(id, s, on);
      setMarked((n) => n + 1);
      onMarked();
    } catch (e) {
      notify(`Not saved: ${(e as Error).message}`);
    }
  }
  const ids = Object.keys(choices);
  return (
    <Panel className="table-panel signal-leads">
      <div className="table-toolbar">
        <strong>{search ? 'Your leads' : 'Leads with a signal'}</strong>
        <span className="row">
          <SearchBox
            value={search}
            onChange={(v) => (setSearch(v), setOffset(0))}
            placeholder="Find any lead to mark…"
          />
          <Select
            label="Signal"
            value={only}
            onChange={(v) => (setSignal(v), setOffset(0))}
            options={[
              { value: '', label: 'Every signal' },
              ...ids.map((id) => ({ value: id, label: signalName(id, choices) })),
            ]}
          />
        </span>
      </div>
      {error && (
        <div className="notice" role="alert">
          Leads could not be loaded: {error}
        </div>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Person</th>
              <th>Campaign</th>
              <th>Signals</th>
              <th>Mark</th>
            </tr>
          </thead>
          <tbody>
            {data?.rows.map((p) => (
              <tr key={p.id}>
                <td>
                  <a href={profileUrl(p.slug)} target="_blank" rel="noreferrer">
                    <strong>{p.name || p.slug}</strong>
                  </a>
                  <small>{[p.title, p.company].filter(Boolean).join(' · ').slice(0, 80)}</small>
                </td>
                <td>
                  {p.campaign}
                  <small>{STATE_LABEL[p.state] || p.state}</small>
                </td>
                <td>
                  <span className="signal-chips">
                    {p.signals.map((s) => (
                      <Badge key={s.id} tone={choices[s.id]?.weight === 3 ? 'connected' : 'draft'}>
                        {signalName(s.id, choices)}
                        {s.by_hand && (
                          <button
                            aria-label={`Remove ${signalName(s.id, choices)} from ${p.name}`}
                            onClick={() => mark(p.id, s.id, false)}
                          >
                            <X size={12} />
                          </button>
                        )}
                      </Badge>
                    ))}
                  </span>
                </td>
                <td>
                  <Select
                    label={`Mark a signal for ${p.name || p.slug}`}
                    value=""
                    onChange={(v) => v && mark(p.id, v, true)}
                    options={[
                      { value: '', label: 'Add…' },
                      ...ids
                        .filter((id) => !p.signals.some((s) => s.id === id))
                        .map((id) => ({ value: id, label: signalName(id, choices) })),
                    ]}
                  />
                </td>
              </tr>
            ))}
            {data && !data.rows.length && (
              <tr>
                <td colSpan={4}>{search ? 'Nobody matches.' : 'Nobody shows a signal yet.'}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {data && data.total > 50 && (
        <div className="table-toolbar">
          <span className="muted">
            {(offset + 1).toLocaleString()}–{Math.min(offset + 50, data.total).toLocaleString()} of{' '}
            {data.total.toLocaleString()}
          </span>
          <span className="row">
            <Button disabled={!offset} onClick={() => setOffset(offset - 50)}>
              Previous
            </Button>
            <Button disabled={offset + 50 >= data.total} onClick={() => setOffset(offset + 50)}>
              Next
            </Button>
          </span>
        </div>
      )}
    </Panel>
  );
}
