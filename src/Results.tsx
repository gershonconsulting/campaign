import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ArrowDown,
  ArrowLeft,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Megaphone,
  MessageSquare,
  Pencil,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {
  campaignMessages,
  campaignPeople,
  followUps,
  markFollowUps,
  personMessages,
  rateReply,
  results,
  savePersonText,
} from './store';
import {
  appVariables,
  delay,
  personalSteps,
  type CampaignMessages,
  type PersonMessage,
  type PersonStep,
  type SentStep,
} from './duplicate';
import {
  buckets,
  conversationLink,
  daysAgo,
  ERROR_LABEL,
  FOLLOW_UP_DAYS,
  followUpStatus,
  hasLevel,
  inCommon,
  LEVELS,
  profileUrl,
  rate,
  REACH,
  REASON_LABEL,
  runningNow,
  shownStatus,
  FIT_LABEL,
  STATE_LABEL,
  STATUS_LABEL,
  sum,
  verdict,
  visible as onScreen,
  type Bucket,
  type FollowUp,
  type Level,
  type People,
  type Reach,
  type ResultCampaign,
  type Results,
  type SharedDay,
} from './results';
import { useCountUp } from './motion';
import { exportCsv } from './export';
import Conversation from './Conversation';
import { Avatar, Badge, Button, Empty, Panel, SearchBox, Select } from './ui';
import { Rated } from './Graphs';
import { rateTone, TARGET } from './tone';

type State = {
  data: Results | null | undefined;
  people: FollowUp[];
  /** Follow-up access only: no campaign results, and LinkedIn is someone else's. */
  helper: boolean;
  error: string;
  reload: () => void;
  setDone: (items: FollowUp[], done: boolean) => Promise<void>;
  setRating: (p: FollowUp, kind: 'fit' | 'interest', value: Level | null) => Promise<void>;
};
const Ctx = createContext<State>({
  data: undefined,
  people: [],
  helper: false,
  error: '',
  reload: () => {},
  setDone: async () => {},
  setRating: async () => {},
});
export const useResults = () => useContext(Ctx);

/** Loads results once for every screen and refreshes them every two minutes. */
export function ResultsProvider({
  children,
  helper = false,
}: {
  children: ReactNode;
  helper?: boolean;
}) {
  const [data, setData] = useState<Results | null | undefined>(undefined),
    [people, setPeople] = useState<FollowUp[]>([]),
    [error, setError] = useState(''),
    [tick, setTick] = useState(0);
  useEffect(() => {
    let on = true;
    Promise.all([helper ? { generated_at: '', campaigns: [], daily: [] } : results(), followUps()])
      .then(([r, f]) => {
        if (!on) return;
        const waiting: Record<string, number> = {};
        for (const p of f || [])
          if (followUpStatus(p) === 'todo')
            waiting[p.campaign_id] = (waiting[p.campaign_id] || 0) + 1;
        setData(
          r && { ...r, campaigns: r.campaigns.map((c) => ({ ...c, todo: waiting[c.id] || 0 })) },
        );
        setPeople(f || []);
        setError('');
      })
      .catch((e) => {
        if (!on) return;
        setError((e as Error).message);
        setData((d) => d ?? null);
      });
    const t = setTimeout(() => setTick((x) => x + 1), 120_000);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [tick, helper]);
  const setDone = async (items: FollowUp[], done: boolean) => {
    const ids = new Set(items.map((x) => x.id));
    setPeople((list) => list.map((x) => (ids.has(x.id) ? { ...x, done } : x)));
    try {
      await markFollowUps(items, done);
    } catch (e) {
      setError((e as Error).message);
    }
    setTick((x) => x + 1);
  };
  const setRating = async (p: FollowUp, kind: 'fit' | 'interest', value: Level | null) => {
    if (value)
      setPeople((list) =>
        list.map((x) => (x.id === p.id ? { ...x, [kind]: value, [`${kind}_by_hand`]: true } : x)),
      );
    try {
      await rateReply(p, kind, value);
    } catch (e) {
      setError((e as Error).message);
    }
    setTick((x) => x + 1);
  };
  return (
    <Ctx.Provider
      value={{
        data,
        people,
        helper,
        error,
        reload: () => setTick((x) => x + 1),
        setDone,
        setRating,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export const day = (v: string | null) =>
  v
    ? new Date(v).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : '–';
export const n = (v: number) => v.toLocaleString('en-US');

export function Gate({ children }: { children: (data: Results) => ReactNode }) {
  const { data, error } = useResults();
  if (data) return <>{children(data)}</>;
  if (error)
    return (
      <div className="notice" role="alert">
        Results could not be loaded: {error}
      </div>
    );
  if (data === undefined) return <div className="notice subtle">Loading results…</div>;
  return (
    <Empty
      title="Sign in to see results"
      description="Results come from the connected workspace, not from local drafts."
    />
  );
}
export function Heading({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="row">{children}</div>
    </div>
  );
}
export function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="stat-card">
      <span className="stat-label">{label}</span>
      <strong>{value}</strong>
      <small>{sub}</small>
    </div>
  );
}

const SERIES = [
  ['i', 'Invitations sent'],
  ['m', 'Messages sent'],
  ['r', 'Replies'],
] as const;
function Trend({ data }: { data: Bucket[] }) {
  const top = Math.max(4, ...data.flatMap((b) => [b.i, b.m, b.r]));
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2500].find((s) => s * 4 >= top)!;
  const max = step * 4 || top;
  const every = Math.ceil(data.length / 8);
  return (
    <>
      <div className="chart-legend">
        {SERIES.map(([k, label]) => (
          <span key={k}>
            <i className={`s-${k}`} />
            {label}
          </span>
        ))}
      </div>
      <div className="chart trend" role="group" aria-label="Invitations, messages and replies">
        {[4, 3, 2, 1, 0].map((v) => (
          <div className="chart-gridline" key={v} style={{ bottom: `${v * 25}%` }}>
            <span>{n(v * step)}</span>
          </div>
        ))}
        <div className="chart-bars">
          {data.map((b, x) => (
            <div
              className="trend-group"
              key={b.key}
              tabIndex={0}
              aria-label={`${b.label}: ${b.i} invitations, ${b.m} messages, ${b.r} replies`}
            >
              {SERIES.map(([k]) => (
                <i className={`s-${k}`} key={k} style={{ height: `${(b[k] / max) * 100}%` }} />
              ))}
              {x % every === 0 && <small>{b.label}</small>}
              <span className={`trend-tip ${x > data.length / 2 ? 'left' : ''}`}>
                <strong>{b.label}</strong>
                {SERIES.map(([k, label]) => (
                  <span key={k}>
                    <i className={`s-${k}`} />
                    {label} <b>{n(b[k])}</b>
                  </span>
                ))}
                <span>
                  Accepted <b>{n(b.a)}</b>
                </span>
              </span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

export function Steps({ rows }: { rows: [string, number, string][] }) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <div className="funnel">
      {rows.map(([label, value, note]) => (
        <div key={label}>
          <div className="row spread">
            <span>
              {label} <small className="muted">{note}</small>
            </span>
            <strong>{n(value)}</strong>
          </div>
          <div className="funnel-track">
            <i style={{ width: `${(value / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CampaignRows({
  list,
  shared,
  navigate,
  onDuplicate,
  compact = false,
}: {
  list: ResultCampaign[];
  shared?: SharedDay[];
  navigate: (p: string) => void;
  onDuplicate?: (c: ResultCampaign) => void;
  compact?: boolean;
}) {
  return (
    <div className="table-wrap">
      <table className="campaign-table results-table">
        <thead>
          <tr>
            <th>Campaign</th>
            <th>Status</th>
            {!compact && <th className="num">Contacts</th>}
            <th className="num">Invitations</th>
            <th className="num" title="Average number of people in common, per invitation">
              In common
            </th>
            <th className="num">Accepted</th>
            <th className="num">Messages</th>
            <th className="num">Replies</th>
            {compact && (
              <th className="num" title="Replies per message sent">
                Success rate
              </th>
            )}
            <th className="num">To follow up</th>
            {!compact && <th>Last activity</th>}
            {onDuplicate && (
              <th>
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {list.map((c) => (
            <tr key={c.id} className="clickable" onClick={() => navigate(`results/${c.id}`)}>
              <td>
                <a
                  className="campaign-name"
                  href={`#results/${c.id}`}
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="campaign-icon">
                    <Megaphone size={18} />
                  </span>
                  <span>
                    <strong title={c.name}>{c.name}</strong>
                    <small>{c.source === 'botdog' ? 'Earlier campaign' : c.sender}</small>
                  </span>
                </a>
              </td>
              <td>
                <Badge>{STATUS_LABEL[shownStatus(c)]}</Badge>
              </td>
              {!compact && <td className="num">{n(c.contacts)}</td>}
              <td className="num">{n(c.invites)}</td>
              <td className="num">{inCommon(shared, '', '9999', c.id).average}</td>
              <td className="num">
                {n(c.accepted)}
                <small>
                  <Rated
                    text={rate(c.accepted, c.invites)}
                    tone={rateTone(c.accepted, c.invites, TARGET.accepted)}
                    target={TARGET.accepted}
                  />
                </small>
              </td>
              <td className="num">{n(c.messages)}</td>
              <td className="num">
                {n(c.replies)}
                {!compact && (
                  <small>
                    <Rated
                      text={rate(c.replies, c.messages)}
                      tone={rateTone(c.replies, c.messages, TARGET.replied)}
                      target={TARGET.replied}
                    />
                  </small>
                )}
              </td>
              {compact && (
                <td className="num">
                  <strong>
                    <Rated
                      text={rate(c.replies, c.messages)}
                      tone={rateTone(c.replies, c.messages, TARGET.replied)}
                      target={TARGET.replied}
                    />
                  </strong>
                </td>
              )}
              <td className="num">
                <strong className={c.todo ? 'todo' : ''}>{n(c.todo)}</strong>
              </td>
              {!compact && <td>{day(c.last_at)}</td>}
              {onDuplicate && (
                <td onClick={(e) => e.stopPropagation()}>
                  <button
                    className="icon-btn"
                    title="Duplicate campaign"
                    aria-label={`Duplicate ${c.name}`}
                    onClick={() => onDuplicate(c)}
                  >
                    <Copy size={16} />
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Fit or Interest, as in Pulse. Members can correct it; a helper only reads it. */
function Rating({ p, kind }: { p: FollowUp; kind: 'fit' | 'interest' }) {
  const { setRating } = useResults();
  const value = p[kind],
    byHand = p[`${kind}_by_hand`],
    label = kind === 'fit' ? 'Fit' : 'Interest';
  if (value === undefined) return null;
  const why = byHand
    ? 'Set by hand'
    : kind === 'interest'
      ? REASON_LABEL[p.reason || ''] || 'Not rated yet'
      : FIT_LABEL[p.fit_from || ''] || 'No job title to compare';
  const tone = `rating ${(value || 'none').toLowerCase()}`;
  if (!p.can_rate)
    return (
      <span className={tone} title={why}>
        {label}: {value || '–'}
      </span>
    );
  return (
    <select
      className={tone}
      title={`${why}. Click to change.`}
      aria-label={`${label} of ${p.name || p.slug}`}
      value={value || ''}
      onChange={(e) => setRating(p, kind, (e.target.value || null) as Level | null)}
    >
      <option value="">{value ? 'Automatic' : `${label}: –`}</option>
      {LEVELS.map((l) => (
        <option key={l} value={l}>
          {label}: {l}
        </option>
      ))}
    </select>
  );
}

export function PeopleLinks({
  list,
  showCampaign = true,
}: {
  list: FollowUp[];
  showCampaign?: boolean;
}) {
  const { setDone, helper } = useResults();
  const [reading, setReading] = useState<FollowUp | null>(null);
  return (
    <div className="followups">
      {list.map((p) => (
        <div className={`followup ${p.done ? 'done' : ''}`} key={p.id}>
          <Avatar name={p.name || '?'} />
          <span className="grow">
            <a href={profileUrl(p.slug)} target="_blank" rel="noreferrer">
              <strong>{p.name || p.slug}</strong>
            </a>
            <small>{[p.title, p.company].filter(Boolean).join(' · ')}</small>
            {showCampaign && (
              <small>
                {helper ? p.campaign : <a href={`#results/${p.campaign_id}`}>{p.campaign}</a>}
              </small>
            )}
          </span>
          <span className="ratings">
            <Rating p={p} kind="fit" />
            <Rating p={p} kind="interest" />
          </span>
          <time title={new Date(p.at).toLocaleString()}>Replied {day(p.at)}</time>
          <Button primary={helper} onClick={() => setReading(p)}>
            <Eye size={15} />
            Read
          </Button>
          {!helper && (
            <a
              className="btn primary"
              href={conversationLink(p).url}
              target="_blank"
              rel="noreferrer"
            >
              <MessageSquare size={15} />
              {conversationLink(p).label}
            </a>
          )}
          <Button onClick={() => setDone([p], !p.done)}>
            {p.done ? <RotateCcw size={15} /> : <Check size={15} />}
            {p.done ? 'Reopen' : 'Done'}
          </Button>
        </div>
      ))}
      {reading && <Conversation person={reading} onClose={() => setReading(null)} />}
    </div>
  );
}

/** The same three columns in every export. */
export const commonColumns = (t: ReturnType<typeof inCommon>) => ({
  people_in_common_average: t.known ? t.average : '',
  invitations_with_someone_in_common: t.known ? t.withAny : '',
  invitations_measured: t.known,
});

const TABS = ['All', 'Running', 'Scheduled', 'Paused', 'Draft', 'Completed', 'Archived'];
export function CampaignResultsList({
  navigate,
  onDuplicate,
}: {
  navigate: (p: string) => void;
  onDuplicate: (c: ResultCampaign) => void;
}) {
  const [tab, setTab] = useState('All'),
    [search, setSearch] = useState('');
  return (
    <Gate>
      {(all) => {
        const data = onScreen(all);
        const inTab = (t: string) =>
          data.campaigns.filter((c) =>
            t === 'All' ? c.status !== 'archived' : shownStatus(c) === t.toLowerCase(),
          );
        const list = inTab(tab).filter((c) => c.name.toLowerCase().includes(search.toLowerCase()));
        return (
          <>
            <div className="tabs status-tabs">
              {TABS.map((t) => (
                <button key={t} className={t === tab ? 'active' : ''} onClick={() => setTab(t)}>
                  {t}
                  <span>{inTab(t).length}</span>
                </button>
              ))}
            </div>
            <Panel className="table-panel live-panel">
              <div className="table-toolbar">
                <SearchBox value={search} onChange={setSearch} placeholder="Search campaigns…" />
                <Button
                  onClick={() =>
                    exportCsv(
                      'campaign-results.csv',
                      list.map((c) => ({
                        campaign: c.name,
                        sent_with: c.source === 'botdog' ? 'Another tool' : 'Campaign',
                        status: STATUS_LABEL[shownStatus(c)],
                        started: c.started_at?.slice(0, 10),
                        contacts: c.contacts,
                        invitations: c.invites,
                        ...commonColumns(inCommon(data.shared, '', '9999', c.id)),
                        accepted: c.accepted,
                        acceptance_rate: rate(c.accepted, c.invites),
                        messages: c.messages,
                        replies: c.replies,
                        reply_rate: rate(c.replies, c.messages),
                        to_follow_up: c.todo,
                      })),
                    )
                  }
                >
                  <Download size={15} />
                  Export CSV
                </Button>
              </div>
              {list.length ? (
                <CampaignRows
                  list={list}
                  shared={data.shared}
                  navigate={navigate}
                  onDuplicate={onDuplicate}
                />
              ) : (
                <Empty title="No campaigns here" description="Try another tab or search." />
              )}
            </Panel>
          </>
        );
      }}
    </Gate>
  );
}

const STEP_NAME: Record<string, string> = {
  visit: 'Profile visit',
  invite: 'Invitation',
  message: 'Message',
  inmail: 'InMail',
};
/** One sequence, step by step. `written` = the general text, with its variables; `save` = one
 * person's texts, which can change until they go out. */
function StepList({
  steps,
  written,
  save,
}: {
  steps: PersonStep[];
  written?: boolean;
  save?: (position: number, text: string) => Promise<void>;
}) {
  const paths = [...new Set(steps.map((s) => s.path || ''))];
  let message = 0;
  const title = (s: SentStep) =>
    s.type === 'message' ? `Message ${++message}` : STEP_NAME[s.type] || s.label || 'Other step';
  return paths.map((path) => {
    message = 0;
    return (
      <Fragment key={path}>
        {path && <h4 className="path-title">{path}</h4>}
        <ol className="sent-steps">
          {steps
            .filter((s) => (s.path || '') === path)
            .map((s, i) => (
              <li key={i}>
                {s.type === 'acceptance' ? (
                  <small className="muted">
                    Continues only if the invitation is accepted within {Math.round(s.hours / 24)}{' '}
                    days
                  </small>
                ) : (
                  <>
                    <strong>{title(s)}</strong>{' '}
                    <small className="muted">
                      {delay(s.hours)}
                      {s.sent_at !== undefined &&
                        ` · ${s.sent_at ? `sent ${new Date(s.sent_at).toLocaleString()}` : 'not sent yet'}`}
                    </small>
                    {s.subject && <p className="subject">Subject: {s.subject}</p>}
                    {save && s.editable && s.position !== undefined ? (
                      <EditableText text={s.text} save={(t) => save(s.position!, t)} />
                    ) : (
                      s.text && (
                        <p className="sent-text">{written ? appVariables(s.text) : s.text}</p>
                      )
                    )}
                    {s.type === 'invite' && !s.text && (
                      <small className="muted"> · without a note</small>
                    )}
                    {s.attachment && <small className="muted">With an attached document</small>}
                  </>
                )}
              </li>
            ))}
        </ol>
      </Fragment>
    );
  });
}

function EditableText({ text, save }: { text: string; save: (t: string) => Promise<void> }) {
  const [draft, setDraft] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  if (draft === null)
    return (
      <>
        {text && <p className="sent-text">{text}</p>}
        <Button onClick={() => (setDraft(text), setError(''))}>
          <Pencil size={14} /> {text ? 'Edit this message' : 'Add a note'}
        </Button>
      </>
    );
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await save(draft);
      setDraft(null);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <div className="edit-text">
      <textarea
        aria-label="Message text"
        rows={Math.min(14, draft.split('\n').length + 3)}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      {error && (
        <p className="notice" role="alert">
          Not saved: {error}
        </p>
      )}
      <div className="row">
        <Button primary disabled={busy || !draft.trim() || draft === text} onClick={submit}>
          {busy ? 'Saving…' : 'Save for this person'}
        </Button>
        <Button disabled={busy} onClick={() => setDraft(null)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

const PAGE = 50;
/** The texts people really get, one person at a time. */
function RealMessages({ id, steps }: { id: string; steps: SentStep[] }) {
  const [at, setAt] = useState(0),
    [page, setPage] = useState<(People & { offset: number }) | null>(null),
    [error, setError] = useState('');
  const offset = at - (at % PAGE),
    person = page?.offset === offset ? page.rows[at - offset] : undefined;
  useEffect(() => {
    let on = true;
    campaignPeople(id, '', '', offset)
      .then((r) => on && r && (setPage({ ...r, offset }), setError('')))
      .catch((e) => on && setError((e as Error).message));
    return () => {
      on = false;
    };
  }, [id, offset]);
  return (
    <>
      <div className="real-person">
        <span>
          {person ? (
            <>
              What <strong>{person.name || person.slug}</strong> receives
              <small className="muted">
                {' '}
                · {n(at + 1)} of {n(page!.total)}
              </small>
            </>
          ) : (
            !error && <span className="muted">Loading people…</span>
          )}
        </span>
        <span className="row">
          {person && (
            <a
              className="text-btn"
              href={conversationLink(person).url}
              target="_blank"
              rel="noreferrer"
            >
              {conversationLink(person).label} <ExternalLink size={13} />
            </a>
          )}
          <Button disabled={!at} onClick={() => setAt(at - 1)}>
            Previous person
          </Button>
          <Button disabled={!page || at + 1 >= page.total} onClick={() => setAt(at + 1)}>
            Next person
          </Button>
        </span>
      </div>
      {error && (
        <div className="notice" role="alert">
          Messages could not be loaded: {error}
        </div>
      )}
      {person && <PersonMessages key={person.id} id={person.id} steps={steps} />}
    </>
  );
}

/** Right under the campaign's name: the texts people receive. The general text comes second when
 * people have their own. */
function Messages({ id }: { id: string }) {
  const [data, setData] = useState<CampaignMessages | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    let on = true;
    campaignMessages(id)
      .then((r) => on && setData(r))
      .catch((e) => on && setError((e as Error).message));
    return () => {
      on = false;
    };
  }, [id]);
  const steps = data?.steps || [];
  return (
    <Panel title="Messages in this campaign" className="messages-panel">
      {error && (
        <div className="notice" role="alert">
          Messages could not be loaded: {error}
        </div>
      )}
      {!data && !error && <p className="muted">Loading messages…</p>}
      {data && !data.steps && (
        <Empty title="No messages" description="They were not kept for this campaign." />
      )}
      {data?.steps && !steps.length && (
        <Empty title="No messages" description="This campaign has no sequence." />
      )}
      {!!steps.length &&
        (data?.personalised ? (
          <>
            <RealMessages key={id} id={id} steps={steps} />
            <details className="general-text">
              <summary>General text, used only for people without their own</summary>
              <StepList steps={steps} written />
            </details>
          </>
        ) : (
          <StepList steps={steps} written />
        ))}
      {data?.source === 'campaign' && steps.filter((s) => s.type === 'message').length === 1 && (
        <p className="muted no-follow-up">
          One message per person: this campaign has no follow-up message.
        </p>
      )}
    </Panel>
  );
}

/** The exact text prepared for one person, to change until it goes out. */
function PersonMessages({ id, steps }: { id: string; steps?: SentStep[] }) {
  const [list, setList] = useState<PersonMessage[] | null>(null),
    [error, setError] = useState(''),
    [tick, setTick] = useState(0);
  useEffect(() => {
    let on = true;
    personMessages(id)
      .then((r) => on && (setList(r || []), setError('')))
      .catch((e) => on && setError((e as Error).message));
    return () => {
      on = false;
    };
  }, [id, tick]);
  if (error) return <p role="alert">Messages could not be loaded: {error}</p>;
  if (!list) return <p className="muted">Loading messages…</p>;
  return (
    <StepList
      steps={personalSteps(steps || (list as SentStep[]), list)}
      save={async (position, text) => {
        await savePersonText(id, position, text);
        setList((l) => l && l.map((m) => (m.position === position ? { ...m, text } : m)));
        setTick((x) => x + 1);
      }}
    />
  );
}

const REACH_TEXT: Record<Reach, string> = {
  nothing: 'Nothing has gone out to them yet',
  sent: 'Invited or messaged, no reply yet',
  replied: 'They answered you',
};
function ReachSection({
  kind,
  label,
  count,
  total,
  active,
  onClick,
}: {
  kind: Reach;
  label: string;
  count: number;
  total: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button className={`reach-section ${kind}`} aria-pressed={active} onClick={onClick}>
      <span className="reach-name">{label}</span>
      <strong aria-hidden="true">{n(useCountUp(count))}</strong>
      <span className="sr-only">{n(count)}</span>
      <span className="reach-share">{rate(count, total)} of this campaign</span>
      <span className="reach-track" aria-hidden="true">
        <i style={{ width: `${total ? (count / total) * 100 : 0}%` }} />
      </span>
      <small>{REACH_TEXT[kind]}</small>
      <span className="reach-go">
        {active ? 'Showing them below' : 'See these people'} <ArrowDown size={14} />
      </span>
    </button>
  );
}
/** Where everyone in the campaign stands: red, orange, green. A click lists those people. */
function ReachSections({
  id,
  refresh,
  state,
  choose,
}: {
  id: string;
  refresh: string;
  state: string;
  choose: (state: Reach) => void;
}) {
  const [counts, setCounts] = useState<Record<Reach, number> | null>(null);
  useEffect(() => {
    let on = true;
    // The list below reports a failure; here the sections just stay away.
    campaignPeople(id, '', '', 0)
      .then((r) => on && setCounts(r?.counts || null))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [id, refresh]);
  if (!counts) return null;
  const total = counts.nothing + counts.sent + counts.replied;
  return (
    <div className="reach-sections" role="group" aria-label="Where everyone stands">
      {REACH.map(([kind, label]) => (
        <ReachSection
          key={kind}
          kind={kind}
          label={label}
          count={counts[kind]}
          total={total}
          active={state === kind}
          onClick={() => choose(kind)}
        />
      ))}
    </div>
  );
}

export function CampaignResults({
  id,
  onDuplicate,
}: {
  id: string;
  onDuplicate: (c: ResultCampaign) => void;
}) {
  const { people } = useResults();
  const [show, setShow] = useState('all'),
    [state, setState] = useState(''),
    everyone = useRef<HTMLDivElement>(null);
  useEffect(() => setState(''), [id]);
  return (
    <Gate>
      {(data) => {
        const c = data.campaigns.find((x) => x.id === id);
        if (!c)
          return (
            <Empty title="Campaign not found" description="It may have been removed.">
              <a className="btn" href="#campaigns">
                All campaigns
              </a>
            </Empty>
          );
        const mine = data.daily.filter((d) => d.c === id),
          replied = people.filter((p) => p.campaign_id === id),
          visible = replied.filter((p) => show === 'all' || followUpStatus(p) === show),
          count = (s: string) => replied.filter((p) => followUpStatus(p) === s).length,
          todo = count('todo'),
          common = inCommon(data.shared, '', '9999', id);
        return (
          <>
            <a className="text-btn back-link" href="#campaigns">
              <ArrowLeft size={15} /> All campaigns
            </a>
            <div className="page-heading">
              <div>
                <h1>{c.name}</h1>
                <p>
                  <Badge>{STATUS_LABEL[shownStatus(c)]}</Badge>{' '}
                  {c.source === 'botdog'
                    ? `Earlier campaign · created ${day(c.started_at)} · final numbers from ${day(c.synced_at)}`
                    : `${c.sender || 'No sender'} · ${c.started_at ? `${shownStatus(c) === 'scheduled' ? 'starts' : 'started'} ${day(c.started_at)}` : 'not started'}`}
                </p>
              </div>
              <div className="row">
                {c.app_campaign_id && (
                  <a className="btn" href={`#campaigns/${c.app_campaign_id}`}>
                    Edit campaign
                  </a>
                )}
                <Button primary onClick={() => onDuplicate(c)}>
                  <Copy size={15} />
                  Duplicate
                </Button>
              </div>
            </div>
            <p className="verdict">{verdict(c, onScreen(data).campaigns)}</p>
            {c.source === 'campaign' && (
              <ReachSections
                key={id}
                id={id}
                refresh={data.generated_at}
                state={state}
                choose={(s) => {
                  setState(s);
                  everyone.current?.scrollIntoView({
                    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches
                      ? 'auto'
                      : 'smooth',
                  });
                }}
              />
            )}
            <div className="stats-grid">
              <Tile
                label="Contacts"
                value={n(c.contacts)}
                sub={`${n(c.in_progress)} in progress${c.skipped ? ` · ${n(c.skipped)} skipped` : ''}${c.failed ? ` · ${n(c.failed)} failed` : ''}`}
              />
              <Tile
                label="Acceptance rate"
                value={rate(c.accepted, c.invites)}
                sub={`${n(c.accepted)} of ${n(c.invites)} invitations`}
              />
              <Tile
                label="Reply rate"
                value={rate(c.replies, c.messages)}
                sub={`${n(c.replies)} replies to ${n(c.messages)} messages`}
              />
              <Tile label="People to follow up" value={n(todo)} sub={`${replied.length} replied`} />
            </div>
            {c.invites > 0 && (
              <p className="verdict">
                {common.known
                  ? `People in common: ${common.average} per invitation on average, and ${common.withAny} of invitations went to someone who shares at least one. Known for ${n(common.known)} of ${n(c.invites)} invitations.`
                  : 'People in common: not recorded for the invitations of this campaign.'}
              </p>
            )}
            <Messages id={id} />
            <br />
            <div className="dashboard-grid">
              <Panel title="Activity over time">
                {mine.length ? (
                  <Trend data={buckets(mine, mine[0].d, mine[mine.length - 1].d)} />
                ) : (
                  <Empty title="No activity yet" description="Sends and replies appear here." />
                )}
              </Panel>
              <Panel title="From contact to reply">
                <Steps
                  rows={[
                    ['Contacts', c.contacts, ''],
                    ...(c.visits
                      ? [['Profile visits', c.visits, ''] as [string, number, string]]
                      : []),
                    ['Invitations sent', c.invites, ''],
                    ['Accepted', c.accepted, rate(c.accepted, c.invites)],
                    ['Messages sent', c.messages, ''],
                    ['Replies', c.replies, rate(c.replies, c.messages)],
                  ]}
                />
              </Panel>
            </div>
            <Panel
              title="People who replied"
              action={
                <Select
                  label="Which replies"
                  value={show}
                  onChange={setShow}
                  options={[
                    { value: 'todo', label: `To follow up (${todo})` },
                    { value: 'older', label: `Older replies (${count('older')})` },
                    { value: 'done', label: `Done (${count('done')})` },
                    { value: 'all', label: `All (${replied.length})` },
                  ]}
                />
              }
            >
              <PeopleLinks list={visible} showCampaign={false} />
              {!visible.length && (
                <Empty
                  title={replied.length ? 'Nobody in this list' : 'No replies yet'}
                  description="Each person who replies gets a link to the LinkedIn conversation."
                />
              )}
            </Panel>
            <div ref={everyone}>
              {c.source === 'campaign' && (
                <Everyone key={id} id={id} state={state} setState={setState} />
              )}
            </div>
          </>
        );
      }}
    </Gate>
  );
}

/** Every person in a campaign run by this platform, 50 at a time. */
function Everyone({
  id,
  state,
  setState,
}: {
  id: string;
  state: string;
  setState: (state: string) => void;
}) {
  const [search, setSearch] = useState(''),
    [offset, setOffset] = useState(0),
    [open, setOpen] = useState(''),
    [data, setData] = useState<People | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    let on = true;
    const t = setTimeout(
      () =>
        campaignPeople(id, state, search, offset)
          .then((r) => on && (setData(r), setError('')))
          .catch((e) => on && setError((e as Error).message)),
      search ? 300 : 0,
    );
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [id, state, search, offset]);
  useEffect(() => setOffset(0), [state]);
  return (
    <>
      <br />
      <Panel className="table-panel live-panel">
        <div className="table-toolbar">
          <strong>Everyone in this campaign</strong>
          <span className="row">
            <SearchBox
              value={search}
              onChange={(v) => (setSearch(v), setOffset(0))}
              placeholder="Search people…"
            />
            <Select
              label="Stage"
              value={state}
              onChange={(v) => (setState(v), setOffset(0))}
              options={[
                { value: '', label: 'Every stage' },
                ...(data?.counts ? REACH.slice(0, 2) : []).map(([value, label]) => ({
                  value: value as string,
                  label,
                })),
                ...Object.entries(STATE_LABEL).map(([value, label]) => ({ value, label })),
              ]}
            />
          </span>
        </div>
        {data?.counts && (
          <div className="reach-filter" role="group" aria-label="Show by status">
            {REACH.map(([value, label]) => (
              <button
                key={value}
                className={`reach ${value}`}
                aria-pressed={state === value}
                onClick={() => (setState(state === value ? '' : value), setOffset(0))}
              >
                {label} {n(data.counts![value])}
              </button>
            ))}
            {state && (
              <button className="text-btn" onClick={() => (setState(''), setOffset(0))}>
                Show everyone
              </button>
            )}
          </div>
        )}
        {error && (
          <div className="notice" role="alert">
            People could not be loaded: {error}
          </div>
        )}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Person</th>
                <th>Status</th>
                <th>Invited</th>
                <th className="num">In common</th>
                <th>Connected</th>
                <th>Last message</th>
                <th>Messages</th>
                <th>LinkedIn</th>
              </tr>
            </thead>
            <tbody>
              {data?.rows.map((p) => (
                <Fragment key={p.id}>
                  <tr>
                    <td>
                      <a href={profileUrl(p.slug)} target="_blank" rel="noreferrer">
                        <strong>{p.name || p.slug}</strong>
                      </a>
                      <small>{[p.title, p.company].filter(Boolean).join(' · ').slice(0, 80)}</small>
                    </td>
                    <td>
                      {p.status ? (
                        <>
                          <span className={`reach ${p.status}`}>
                            {REACH.find(([v]) => v === p.status)?.[1]}
                          </span>
                          {p.status !== 'replied' && (
                            <small>{STATE_LABEL[p.state] || p.state}</small>
                          )}
                        </>
                      ) : (
                        STATE_LABEL[p.state] || p.state
                      )}
                      {p.last_error && <small>{ERROR_LABEL[p.last_error] || p.last_error}</small>}
                    </td>
                    <td>{day(p.invite_sent_at)}</td>
                    <td className="num">{p.shared_connections ?? '–'}</td>
                    <td>{day(p.connected_at)}</td>
                    <td>{day(p.last_message_at)}</td>
                    <td>
                      <button
                        className="text-btn"
                        aria-expanded={open === p.id}
                        onClick={() => setOpen(open === p.id ? '' : p.id)}
                      >
                        {open === p.id ? 'Hide' : 'Read'}
                      </button>
                    </td>
                    <td>
                      {p.last_message_at || p.thread ? (
                        <a
                          className="text-btn"
                          href={conversationLink(p).url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {p.thread ? 'Conversation' : 'Profile'} <ExternalLink size={13} />
                        </a>
                      ) : (
                        '–'
                      )}
                    </td>
                  </tr>
                  {open === p.id && (
                    <tr>
                      <td colSpan={8}>
                        <PersonMessages id={p.id} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {data && !data.rows.length && (
                <tr>
                  <td colSpan={8}>Nobody matches.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {data && data.total > 50 && (
          <div className="table-toolbar">
            <span className="muted">
              {n(offset + 1)}–{n(Math.min(offset + 50, data.total))} of {n(data.total)}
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
    </>
  );
}

const levelOptions = (kind: string) => [
  { value: '', label: `Any ${kind}` },
  ...LEVELS.map((l) => ({ value: l, label: `${l} ${kind}` })),
  { value: 'none', label: `No ${kind} rating` },
];
export function FollowUps() {
  const { people, helper, error } = useResults();
  const [show, setShow] = useState('todo'),
    [campaign, setCampaign] = useState(''),
    [fit, setFit] = useState(''),
    [interest, setInterest] = useState(''),
    [search, setSearch] = useState(''),
    [limit, setLimit] = useState(50);
  const list = useMemo(() => {
    return people.filter(
      (p) =>
        (show === 'all' || followUpStatus(p) === show) &&
        (!campaign || p.campaign_id === campaign) &&
        hasLevel(p.fit, fit) &&
        hasLevel(p.interest, interest) &&
        `${p.name} ${p.company}`.toLowerCase().includes(search.toLowerCase()),
    );
  }, [people, show, campaign, fit, interest, search]);
  const names = [...new Map(people.map((p) => [p.campaign_id, p.campaign]))];
  return (
    <>
      <Heading
        title="Follow-ups"
        description={
          helper
            ? 'Everyone who replied. Read the conversation, then mark the person as done.'
            : 'Everyone who replied. Read the conversation here or open it on LinkedIn; nothing you or they write is stored here.'
        }
      />
      <Gate>
        {() => (
          <>
            {error && (
              <div className="notice" role="alert">
                {error}
              </div>
            )}
            <div className="followup-filters">
              <SearchBox value={search} onChange={setSearch} placeholder="Search people…" />
              <Select
                label="Status"
                value={show}
                onChange={setShow}
                options={[
                  { value: 'todo', label: 'To follow up' },
                  { value: 'older', label: 'Older replies' },
                  { value: 'done', label: 'Done' },
                  { value: 'all', label: 'All replies' },
                ]}
              />
              <Select
                label="Campaign"
                value={campaign}
                onChange={setCampaign}
                options={[
                  { value: '', label: 'All campaigns' },
                  ...names.map(([value, label]) => ({ value, label })),
                ]}
              />
              <Select label="Fit" value={fit} onChange={setFit} options={levelOptions('fit')} />
              <Select
                label="Interest"
                value={interest}
                onChange={setInterest}
                options={levelOptions('interest')}
              />
            </div>
            <p className="muted">
              Interest comes from the prospect's last answer. Fit compares the profile with the ICP;
              until campaigns have their own target customer, that is Gershon's ICP in Radar.
            </p>
            <Panel title={`${n(list.length)} ${list.length === 1 ? 'person' : 'people'}`}>
              <PeopleLinks list={list.slice(0, limit)} />
              {!list.length && (
                <Empty title="Nobody in this list" description="New replies appear here." />
              )}
              {list.length > limit && (
                <Button className="full-width" onClick={() => setLimit(limit + 50)}>
                  Show more
                </Button>
              )}
            </Panel>
          </>
        )}
      </Gate>
    </>
  );
}
