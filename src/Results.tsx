import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  ExternalLink,
  Eye,
  Megaphone,
  MessageSquare,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {
  campaignPeople,
  findConversation,
  followUps,
  markFollowUps,
  rateReply,
  results,
} from './store';
import {
  buckets,
  conversationUrl,
  daysAgo,
  FOLLOW_UP_DAYS,
  followUpStatus,
  hasLevel,
  LEVELS,
  profileUrl,
  rate,
  REASON_LABEL,
  STATE_LABEL,
  STATUS_LABEL,
  sum,
  threadId,
  verdict,
  type Bucket,
  type FollowUp,
  type Level,
  type People,
  type ResultCampaign,
  type Results,
} from './results';
import { exportCsv } from './export';
import Conversation from './Conversation';
import { Avatar, Badge, Button, Empty, Panel, SearchBox, Select } from './ui';

type State = {
  data: Results | null | undefined;
  people: FollowUp[];
  /** Follow-up access only: no campaign results, and LinkedIn is someone else's. */
  helper: boolean;
  error: string;
  reload: () => void;
  setDone: (items: FollowUp[], done: boolean) => Promise<void>;
  setRating: (p: FollowUp, kind: 'fit' | 'interest', value: Level | null) => Promise<void>;
  setThread: (p: FollowUp, thread: string) => void;
};
const Ctx = createContext<State>({
  data: undefined,
  people: [],
  helper: false,
  error: '',
  reload: () => {},
  setDone: async () => {},
  setRating: async () => {},
  setThread: () => {},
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
  const setThread = (p: FollowUp, thread: string) =>
    setPeople((list) => list.map((x) => (x.id === p.id ? { ...x, thread } : x)));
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
        setThread,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

const day = (v: string | null) =>
  v
    ? new Date(v).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : '–';
const n = (v: number) => v.toLocaleString('en-US');
const PERIODS = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: '365', label: 'Last 12 months' },
];

function Gate({ children }: { children: (data: Results) => ReactNode }) {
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
function Heading({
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
function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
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

function Steps({ rows }: { rows: [string, number, string][] }) {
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

function CampaignRows({
  list,
  navigate,
  compact = false,
}: {
  list: ResultCampaign[];
  navigate: (p: string) => void;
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
            <th className="num">Accepted</th>
            <th className="num">Messages</th>
            <th className="num">Replies</th>
            <th className="num">To follow up</th>
            {!compact && <th>Last activity</th>}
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
                    <small>{c.source === 'botdog' ? 'Sent with Botdog' : c.sender}</small>
                  </span>
                </a>
              </td>
              <td>
                <Badge>{STATUS_LABEL[c.status]}</Badge>
              </td>
              {!compact && <td className="num">{n(c.contacts)}</td>}
              <td className="num">{n(c.invites)}</td>
              <td className="num">
                {n(c.accepted)}
                <small>{rate(c.accepted, c.invites)}</small>
              </td>
              <td className="num">{n(c.messages)}</td>
              <td className="num">
                {n(c.replies)}
                <small>{rate(c.replies, c.messages)}</small>
              </td>
              <td className="num">
                <strong className={c.todo ? 'todo' : ''}>{n(c.todo)}</strong>
              </td>
              {!compact && <td>{day(c.last_at)}</td>}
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
      : value
        ? 'From your target profile in Radar'
        : 'No job title to rate';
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

/** People from Botdog have no thread until it is looked up: open the tab at once
 * (browsers block it later), then send it to the exact thread. If LinkedIn does not
 * answer in time, the tab goes to the conversation with that person instead. */
async function openThread(e: MouseEvent, p: FollowUp, found: (thread: string) => void) {
  if (threadId(p.thread) || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const tab = window.open('', '_blank');
  if (!tab) return; // blocked: the link itself still works
  e.preventDefault();
  tab.document.title = 'Opening conversation…';
  tab.document.body.textContent = `Opening your LinkedIn conversation with ${p.name || p.slug}…`;
  tab.opener = null;
  const thread = await Promise.race([
    findConversation(p).catch(() => null),
    new Promise<null>((r) => setTimeout(() => r(null), 10_000)),
  ]);
  if (thread) found(thread);
  tab.location.replace(conversationUrl(thread, p.slug));
}

function PeopleLinks({ list, showCampaign = true }: { list: FollowUp[]; showCampaign?: boolean }) {
  const { setDone, setThread, helper } = useResults();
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
              href={conversationUrl(p.thread, p.slug)}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => openThread(e, p, (t) => setThread(p, t))}
            >
              <MessageSquare size={15} />
              Open conversation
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

export function Dashboard({
  navigate,
  children,
}: {
  navigate: (p: string) => void;
  children?: ReactNode;
}) {
  const { people, reload } = useResults();
  const [days, setDays] = useState('30');
  return (
    <>
      <Heading
        title="Dashboard"
        description="What your campaigns produced, and who is waiting for you."
      >
        <Select label="Period" value={days} onChange={setDays} options={PERIODS} />
        <Button onClick={reload}>
          <RefreshCw size={15} />
          Refresh
        </Button>
        {children}
      </Heading>
      <Gate>
        {(data) => {
          const from = daysAgo(Number(days)),
            to = daysAgo(1),
            t = sum(data.daily, from, to),
            before = sum(data.daily, daysAgo(Number(days) * 2), daysAgo(Number(days) + 1)),
            todo = people.filter((p) => followUpStatus(p) === 'todo'),
            running = data.campaigns.filter((c) => c.status === 'running'),
            recent = data.campaigns.filter((c) => c.invites || c.messages).slice(0, 6);
          return (
            <>
              <div className="stats-grid">
                <Tile
                  label="Invitations sent"
                  value={n(t.i)}
                  sub={`${n(before.i)} in the period before`}
                />
                <Tile
                  label="Acceptance rate"
                  value={rate(t.a, t.i)}
                  sub={`${n(t.a)} accepted · ${rate(before.a, before.i)} before`}
                />
                <Tile
                  label="Reply rate"
                  value={rate(t.r, t.m)}
                  sub={`${n(t.r)} replies to ${n(t.m)} messages · ${rate(before.r, before.m)} before`}
                />
                <a className="stat-card link" href="#inbox">
                  <span className="stat-label">People to follow up</span>
                  <strong className="todo">{n(todo.length)}</strong>
                  <small>Replied in the last {FOLLOW_UP_DAYS} days</small>
                </a>
              </div>
              <div className="dashboard-grid">
                <Panel title="Activity">
                  <Trend data={buckets(data.daily, from, to)} />
                </Panel>
                <Panel title="From invitation to reply">
                  <Steps
                    rows={[
                      ['Invitations sent', t.i, ''],
                      ['Accepted', t.a, rate(t.a, t.i)],
                      ['Messages sent', t.m, ''],
                      ['Replies', t.r, rate(t.r, t.m)],
                    ]}
                  />
                </Panel>
              </div>
              <Panel
                title="Latest replies to follow up"
                action={
                  <a className="text-btn" href="#inbox">
                    See all {n(todo.length)}
                  </a>
                }
              >
                <PeopleLinks list={todo.slice(0, 5)} />
                {!todo.length && (
                  <Empty title="Nobody is waiting" description="New replies appear here." />
                )}
              </Panel>
              <br />
              <Panel className="table-panel" title="">
                <div className="table-toolbar">
                  <strong>Campaign results, all time</strong>
                  <span className="muted">
                    {running.length} running · {data.campaigns.length} in total ·{' '}
                    <a className="text-btn" href="#campaigns">
                      See all
                    </a>
                  </span>
                </div>
                <CampaignRows list={recent} navigate={navigate} compact />
              </Panel>
            </>
          );
        }}
      </Gate>
    </>
  );
}

const TABS = ['All', 'Running', 'Paused', 'Draft', 'Completed', 'Archived'];
export function CampaignResultsList({ navigate }: { navigate: (p: string) => void }) {
  const [tab, setTab] = useState('All'),
    [search, setSearch] = useState('');
  return (
    <Gate>
      {(data) => {
        const inTab = (t: string) =>
          data.campaigns.filter((c) =>
            t === 'All' ? c.status !== 'archived' : c.status === t.toLowerCase(),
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
                        sent_with: c.source === 'botdog' ? 'Botdog' : 'Campaign',
                        status: STATUS_LABEL[c.status],
                        started: c.started_at?.slice(0, 10),
                        contacts: c.contacts,
                        invitations: c.invites,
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
                <CampaignRows list={list} navigate={navigate} />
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

export function CampaignResults({ id }: { id: string }) {
  const { people } = useResults();
  const [show, setShow] = useState('all');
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
          todo = count('todo');
        return (
          <>
            <a className="text-btn back-link" href="#campaigns">
              <ArrowLeft size={15} /> All campaigns
            </a>
            <div className="page-heading">
              <div>
                <h1>{c.name}</h1>
                <p>
                  <Badge>{STATUS_LABEL[c.status]}</Badge>{' '}
                  {c.source === 'botdog'
                    ? `Sent with Botdog · created ${day(c.started_at)} · numbers read ${c.synced_at ? new Date(c.synced_at).toLocaleString() : 'soon'}`
                    : `${c.sender || 'No sender'} · ${c.started_at ? `started ${day(c.started_at)}` : 'not started'}`}
                </p>
              </div>
              {c.app_campaign_id && (
                <a className="btn" href={`#campaigns/${c.app_campaign_id}`}>
                  Edit campaign
                </a>
              )}
            </div>
            <p className="verdict">{verdict(c, data.campaigns)}</p>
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
            {c.source === 'campaign' && <Everyone id={id} />}
          </>
        );
      }}
    </Gate>
  );
}

/** Every person in a campaign run by this platform, 50 at a time. */
function Everyone({ id }: { id: string }) {
  const [state, setState] = useState(''),
    [search, setSearch] = useState(''),
    [offset, setOffset] = useState(0),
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
                ...Object.entries(STATE_LABEL).map(([value, label]) => ({ value, label })),
              ]}
            />
          </span>
        </div>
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
                <th>Stage</th>
                <th>Invited</th>
                <th>Connected</th>
                <th>Last message</th>
                <th>LinkedIn</th>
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
                    {STATE_LABEL[p.state] || p.state}
                    {p.last_error && <small>{p.last_error}</small>}
                  </td>
                  <td>{day(p.invite_sent_at)}</td>
                  <td>{day(p.connected_at)}</td>
                  <td>{day(p.last_message_at)}</td>
                  <td>
                    {p.last_message_at || p.thread ? (
                      <a
                        className="text-btn"
                        href={conversationUrl(p.thread, p.slug)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Conversation <ExternalLink size={13} />
                      </a>
                    ) : (
                      '–'
                    )}
                  </td>
                </tr>
              ))}
              {data && !data.rows.length && (
                <tr>
                  <td colSpan={6}>Nobody matches.</td>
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
      {!!data?.steps.length && (
        <Panel title="What this campaign sends">
          <ol className="sent-steps">
            {data.steps.map((s, i) => (
              <li key={i}>
                <strong>
                  {{ visit: 'Profile visit', invite: 'Invitation', message: 'Message' }[s.type] ||
                    s.type}
                </strong>{' '}
                <small className="muted">
                  {s.delay_days
                    ? `after ${s.delay_days} day${s.delay_days > 1 ? 's' : ''}`
                    : 'right away'}
                </small>
                {s.text && <p>{s.text}</p>}
              </li>
            ))}
          </ol>
        </Panel>
      )}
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
