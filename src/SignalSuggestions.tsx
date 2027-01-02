import { useEffect, useState } from 'react';
import { Check, Plus, Sparkles } from 'lucide-react';
import { type Choices, addOwn, choose, signalName } from './signals';
import { isLocal, writerAction } from './store';
import { Badge, Button, Panel } from './ui';

type Suggested = { id: string; name: string; weight: 1 | 3; reason: string };

/** Signals proposed for this company, each with its reason. Only what the user adds is used. */
export function SignalSuggestions({
  choices,
  onSave,
  clientId,
  beforeRequest,
  navigate,
}: {
  choices: Choices;
  onSave: (c: Choices) => void;
  clientId: string;
  beforeRequest: () => Promise<unknown>;
  navigate: (p: string) => void;
}) {
  const [items, setItems] = useState<Suggested[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const chosen = Object.keys(choices);
  async function suggest() {
    setBusy(true);
    setError('');
    try {
      await beforeRequest();
      setItems((await writerAction('suggest-signals', { clientId, choices })).signals);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }
  useEffect(() => {
    if (!isLocal && !chosen.length) void suggest();
  }, []);
  const idOf = (s: Suggested) =>
    s.id ||
    Object.keys(choices).find((id) => choices[id].name?.toLowerCase() === s.name.toLowerCase());
  const has = (c: Choices, s: Suggested) =>
    s.id ? !!c[s.id] : Object.values(c).some((x) => x.name?.toLowerCase() === s.name.toLowerCase());
  const add = (c: Choices, s: Suggested): Choices => {
    if (has(c, s)) return c;
    if (s.id) return choose(c, s.id, s.weight);
    const own = `own:${crypto.randomUUID().slice(0, 8)}`;
    const next = addOwn(c, s.name, own.slice(4));
    return next === c ? c : choose(next, own, s.weight);
  };
  const left = items.filter((s) => !has(choices, s));
  const others = chosen.filter((id) => !items.some((s) => idOf(s) === id));
  return (
    <Panel
      className="signals"
      title="Suggested for your company"
      action={
        left.length > 1 && (
          <Button onClick={() => onSave(left.reduce(add, choices))}>
            <Plus size={16} />
            Add all
          </Button>
        )
      }
    >
      {busy && <p role="status">Choosing signals from what you sell. This can take a minute…</p>}
      {error && (
        <p className="material-error" role="alert">
          {error}
        </p>
      )}
      <ul>
        {items.map((s) => {
          const on = has(choices, s);
          return (
            <li key={s.id || s.name}>
              <div>
                <strong>{s.name}</strong>{' '}
                <Badge tone={s.weight === 3 ? 'connected' : 'draft'}>
                  {s.weight === 3 ? 'Strong sign' : 'Good sign'}
                </Badge>
                <span>{s.reason}</span>
              </div>
              <Button
                aria-label={`${on ? 'Remove' : 'Add'} ${s.name}`}
                onClick={() => onSave(on ? choose(choices, idOf(s)!, 0) : add(choices, s))}
              >
                {on ? <Check size={16} /> : <Plus size={16} />}
                {on ? 'Added' : 'Add'}
              </Button>
            </li>
          );
        })}
        {others.map((id) => (
          <li key={id}>
            <div>
              <strong>{signalName(id, choices)}</strong>
              <span>You chose this one.</span>
            </div>
            <Button
              aria-label={`Remove ${signalName(id, choices)}`}
              onClick={() => onSave(choose(choices, id, 0))}
            >
              <Check size={16} />
              Added
            </Button>
          </li>
        ))}
      </ul>
      <div className="row">
        {!isLocal && (
          <Button disabled={busy} onClick={() => void suggest()}>
            <Sparkles size={16} />
            {items.length || error ? 'Suggest again' : 'Suggest signals'}
          </Button>
        )}
        <Button onClick={() => navigate('signals')}>See every signal</Button>
      </div>
    </Panel>
  );
}
