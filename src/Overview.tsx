/** Dashboard, Summary, Growth and Personas: the same layout as Radar's pages, with Campaign's own numbers. */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import {
  campaignPersonas,
  growth,
  growthFigures,
  type CampaignPersona,
  type Grain,
  type Metric,
  type Share,
  type TitleRow,
} from './overview';
import {
  daysAgo,
  followUpStatus,
  FOLLOW_UP_DAYS,
  inCommon,
  LEVELS,
  newYorkDay,
  profileUrl,
  rate,
  runningNow,
  shownStatus,
  sum,
  visible as onScreen,
  type Daily,
  type FollowUp,
  type ResultCampaign,
  type Results,
} from './results';
import { CampaignRows, day, Gate, Heading, n, Steps, useResults } from './Results';
import { Counting, Dial } from './Graphs';
import { ENOUGH_SENT, rateTone, TARGET, type Tone } from './tone';
import { personaRows } from './store';
import { Badge, Button, Empty, Panel, Select } from './ui';

const LINES: { key: Metric; name: string; tone: string }[] = [
  { key: 'i', name: 'Invitations', tone: 's-i' },
  { key: 'm', name: 'Messages', tone: 's-m' },
  { key: 'r', name: 'Replies', tone: 's-r' },
];
type Series = { name: string; tone: string; values: number[] };
/** Lines over time. They draw themselves; pointing at a day reads it, and the legend hides a line. */
function Lines({ labels, series, label }: { labels: string[]; series: Series[]; label: string }) {
  const [hidden, setHidden] = useState<string[]>([]);
  const shown = series.filter((s) => !hidden.includes(s.name)),
    max = scale(Math.max(...shown.flatMap((s) => s.values), 0)),
    x = (i: number) => ((i + 0.5) / labels.length) * 100,
    y = (v: number) => 100 - (v / max) * 100,
    every = Math.ceil(labels.length / 7);
  const toggle = (name: string) =>
    setHidden(
      hidden.includes(name)
        ? hidden.filter((h) => h !== name)
        : // The last line stays.
          shown.length > 1
          ? [...hidden, name]
          : hidden,
    );
  return (
    <>
      <div className="chart-legend">
        {series.map((s) => (
          <button
            type="button"
            key={s.name}
            aria-pressed={!hidden.includes(s.name)}
            title={`Show or hide ${s.name.toLowerCase()}`}
            onClick={() => toggle(s.name)}
          >
            <i className={s.tone} />
            {s.name}
          </button>
        ))}
      </div>
      <div className="chart trend" role="group" aria-label={label}>
        <Grid max={max} />
        <div className="chart-bars line-chart">
          <svg
            key={`${labels.length} ${labels[0]}`}
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {shown.map((s) => {
              const points = s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ');
              return (
                <g key={s.name}>
                  <polygon
                    className={s.tone}
                    points={`${x(0)},100 ${points} ${x(labels.length - 1)},100`}
                  />
                  <polyline className={s.tone} points={points} />
                </g>
              );
            })}
          </svg>
          {labels.map((l, i) => (
            <Hover
              key={i}
              title={l}
              left={i > labels.length / 2}
              rows={shown.map((s) => [s.tone, s.name, s.values[i]])}
            >
              {shown.map((s) => (
                <em
                  key={s.name}
                  className={`dot ${s.tone}`}
                  style={{ bottom: `${100 - y(s.values[i])}%` }}
                />
              ))}
              {i % every === 0 && <small>{l}</small>}
            </Hover>
          ))}
        </div>
      </div>
    </>
  );
}
function Bars({ labels, series, label }: { labels: string[]; series: Series; label: string }) {
  const max = scale(Math.max(...series.values, 0)),
    every = Math.ceil(labels.length / 7);
  return (
    <div className="chart trend" role="group" aria-label={label}>
      <Grid max={max} />
      <div className="chart-bars">
        {labels.map((l, i) => (
          <Hover
            key={i}
            title={l}
            left={i > labels.length / 2}
            rows={[[series.tone, series.name, series.values[i]]]}
          >
            <i
              className={`rise ${series.tone}`}
              style={{
                height: `${(series.values[i] / max) * 100}%`,
                animationDelay: `${(i * 400) / labels.length}ms`,
              }}
            />
            {i % every === 0 && <small>{l}</small>}
          </Hover>
        ))}
      </div>
    </div>
  );
}
function Hover({
  title,
  rows,
  left,
  children,
}: {
  title: string;
  rows: [string, string, number][];
  left: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className="trend-group"
      tabIndex={0}
      aria-label={`${title}: ${rows.map(([, name, v]) => `${v} ${name.toLowerCase()}`).join(', ')}`}
    >
      {children}
      <span className={`trend-tip ${left ? 'left' : ''}`}>
        <strong>{title}</strong>
        {rows.map(([tone, name, v]) => (
          <span key={name}>
            <i className={tone} />
            {name} <b>{n(v)}</b>
          </span>
        ))}
      </span>
    </div>
  );
}
/** The top of the axis: four equal steps of a round number. */
const scale = (top: number) => {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2500].find((s) => s * 4 >= top);
  return step ? step * 4 : top;
};
const Grid = ({ max }: { max: number }) => (
  <>
    {[4, 3, 2, 1, 0].map((v) => (
      <div className="chart-gridline" key={v} style={{ bottom: `${v * 25}%` }}>
        <span>{n((max / 4) * v)}</span>
      </div>
    ))}
  </>
);

function Kpi({
  value,
  label,
  sub,
  href,
  tone = '',
}: {
  value: string;
  label: string;
  sub: string;
  href: string;
  tone?: string;
}) {
  return (
    <a className={`kpi ${tone}`} href={href}>
      <strong>
        <Counting text={value} />
      </strong>
      <span>{label}</span>
      <small>{sub}</small>
    </a>
  );
}
const Hint = ({ children }: { children: ReactNode }) => <small className="hint">{children}</small>;

/** Name, bar and figure, longest first unless the caller sorted it. */
function Leaders({
  rows,
  empty,
}: {
  rows: { id: string; name: string; share: number; text: string; href: string; tone?: Tone }[];
  empty: string;
}) {
  if (!rows.length) return <p className="muted">{empty}</p>;
  return (
    <div className="leaders">
      {rows.map((r) => (
        <a key={r.id} href={r.href} title={r.name} className={r.tone && `tone-${r.tone}`}>
          <span>{r.name}</span>
          <i>
            <b style={{ width: `${Math.round(r.share * 100)}%` }} />
          </i>
          <em>{r.text}</em>
        </a>
      ))}
    </div>
  );
}
const link = (c: ResultCampaign) => `#results/${c.id}`;
const successRows = (list: ResultCampaign[]) =>
  [...list]
    .sort((a, b) => b.replies / (b.messages || 1) - a.replies / (a.messages || 1))
    .map((c) => ({
      id: c.id,
      name: c.name,
      share: c.messages ? Math.min(c.replies / c.messages / 0.2, 1) : 0,
      tone: rateTone(c.replies, c.messages, TARGET.replied),
      text: c.messages
        ? `${rate(c.replies, c.messages)} · ${n(c.replies)} of ${n(c.messages)}`
        : c.invites
          ? 'No messages yet'
          : 'Nothing sent yet',
      href: link(c),
    }));
function countRows(list: ResultCampaign[], key: 'replies' | 'messages' | 'invites') {
  const rows = list.filter((c) => c[key]).sort((a, b) => b[key] - a[key]);
  return rows.slice(0, 6).map((c) => ({
    id: c.id,
    name: c.name,
    share: c[key] / rows[0][key],
    text: n(c[key]),
    href: link(c),
  }));
}
const all = (list: ResultCampaign[]) =>
  list.reduce(
    (t, c) => ({
      i: t.i + c.invites,
      a: t.a + c.accepted,
      m: t.m + c.messages,
      r: t.r + c.replies,
      people: t.people + c.contacts,
      active: t.active + c.in_progress,
    }),
    { i: 0, a: 0, m: 0, r: 0, people: 0, active: 0 },
  );

const FIT = [...LEVELS, 'Not rated'] as const;
const FIT_COLOR = {
  High: 'var(--good-fill)',
  Medium: 'var(--near-fill)',
  Low: 'var(--bad-fill)',
  'Not rated': '#cbd5e1',
};
function fitCounts(people: FollowUp[]) {
  return FIT.map((level) => ({
    level,
    count: people.filter((p) => (p.fit || 'Not rated') === level).length,
  }));
}
function FitRing({ people }: { people: FollowUp[] }) {
  const counts = fitCounts(people),
    [on, setOn] = useState('');
  const shown = counts.find((c) => c.level === on);
  let from = 0;
  return (
    <>
      <a className="ring" href="#inbox" aria-label="Open the follow-ups">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle className="ring-track" cx="50" cy="50" r="40" pathLength="100" />
          {counts.map(({ level, count }, i) => {
            const size = (count / (people.length || 1)) * 100,
              start = from;
            from += size;
            return (
              count > 0 && (
                <circle
                  key={level}
                  className={on && on !== level ? 'dim' : ''}
                  cx="50"
                  cy="50"
                  r="40"
                  pathLength="100"
                  strokeDasharray={`${Math.max(size - 0.6, 0.4)} 100`}
                  strokeDashoffset={-start}
                  style={{ stroke: FIT_COLOR[level], animationDelay: `${i * 160}ms` }}
                  onMouseEnter={() => setOn(level)}
                  onMouseLeave={() => setOn('')}
                />
              )
            );
          })}
        </svg>
        <span>
          <strong>
            <Counting text={n(shown ? shown.count : people.length)} />
          </strong>
          {shown ? (shown.level === 'Not rated' ? 'not rated' : `${shown.level} fit`) : 'replied'}
        </span>
      </a>
      <div className="chart-legend ring-legend">
        {counts.map((c) => (
          <span key={c.level} onMouseEnter={() => setOn(c.level)} onMouseLeave={() => setOn('')}>
            <i style={{ background: FIT_COLOR[c.level] }} />
            {c.level} · {n(c.count)}
          </span>
        ))}
      </div>
    </>
  );
}

/** Accepted invitations and replies against their targets. Choosing a dial lists its campaigns. */
function ResultDials({
  list,
  total: t,
}: {
  list: ResultCampaign[];
  total: ReturnType<typeof all>;
}) {
  const [which, setWhich] = useState<'accepted' | 'replied'>('replied');
  const kinds = {
    accepted: { label: 'Invitations accepted', part: 'accepted', whole: 'invites' },
    replied: { label: 'Replies per message', part: 'replies', whole: 'messages' },
  } as const;
  const { part, whole, label } = kinds[which],
    target = TARGET[which],
    rows = list
      .filter((c) => c[whole])
      .sort((a, b) => b[whole] - a[whole])
      .slice(0, 6)
      .map((c) => ({
        id: c.id,
        name: c.name,
        share: Math.min(c[part] / c[whole] / ((target * 2) / 100), 1),
        tone: rateTone(c[part], c[whole], target),
        text: `${rate(c[part], c[whole])} · ${n(c[part])} of ${n(c[whole])}`,
        href: link(c),
      }));
  const dial = (key: 'accepted' | 'replied', got: number, sent: number) => {
    const goal = TARGET[key],
      tone = rateTone(got, sent, goal),
      missing = Math.ceil((sent * goal) / 100) - got;
    return (
      <Dial
        label={kinds[key].label}
        percent={sent ? (got / sent) * 100 : 0}
        text={rate(got, sent)}
        target={goal}
        full={goal * 2}
        tone={tone}
        detail={`${n(got)} of ${n(sent)} · target ${goal}%`}
        more={
          tone === 'none'
            ? `Judged from ${ENOUGH_SENT} sends`
            : missing > 0
              ? `${n(missing)} more to reach the target`
              : 'The target is reached'
        }
        selected={which === key}
        onSelect={() => setWhich(key)}
      />
    );
  };
  return (
    <Panel title="Results: reached and target" action={<Hint>all campaigns, all time</Hint>}>
      <div className="result-dials">
        <div className="dials">
          {dial('accepted', t.a, t.i)}
          {dial('replied', t.r, t.m)}
        </div>
        <div>
          <h3>
            {label} <Hint>per campaign, most sent first</Hint>
          </h3>
          <div className="with-target" key={which}>
            <Leaders rows={rows} empty="Nothing sent yet." />
          </div>
        </div>
      </div>
    </Panel>
  );
}

const RANGES = [
  { value: '14', label: 'Last 14 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: '0', label: 'All time' },
];
/** One value per day, quiet days included. */
function daySeries(daily: Daily[], days: number) {
  const points = LINES.map((l) => growth(daily, l.key, 'day'));
  const cut = (p: (typeof points)[number]) => (days ? p.slice(-days) : p);
  return {
    labels: cut(points[0]).map((p) => p.label),
    series: LINES.map((l, x) => ({
      name: l.name,
      tone: l.tone,
      values: cut(points[x]).map((p) => p.count),
    })),
  };
}

/** Whether anything went out lately, in one line. */
function health(data: Results, running: number, now = new Date()) {
  const last = data.campaigns.reduce((s, c) => (c.last_at && c.last_at > s ? c.last_at : s), '');
  if (!last) return { ok: false, text: 'Nothing has been sent yet. Start a campaign to begin.' };
  const days = Math.round((Date.parse(newYorkDay(now)) - Date.parse(newYorkDay(last))) / 86400000);
  const when = days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  if (!running) return { ok: false, text: `No campaign is running. Last sent ${when}.` };
  return days <= 3
    ? { ok: true, text: `Sending works: the last invitation or message went out ${when}.` }
    : { ok: false, text: `Nothing has gone out for ${days} days. Check the running campaigns.` };
}

export function Dashboard({ children, usage }: { children?: ReactNode; usage?: ReactNode }) {
  const { people, reload } = useResults();
  const [days, setDays] = useState('30');
  return (
    <>
      <Heading
        title="Dashboard"
        description="Your campaigns at a glance: what is running, how well it works, and what needs you today."
      >
        <Button onClick={reload}>
          <RefreshCw size={15} />
          Refresh
        </Button>
        {children}
      </Heading>
      <Gate>
        {(everything) => {
          const data = onScreen(everything),
            running = runningNow(data.campaigns),
            t = all(data.campaigns),
            week = sum(data.daily, daysAgo(7)),
            state = health(data, running.list.length),
            todo = people.filter((p) => followUpStatus(p) === 'todo'),
            strong = todo.filter((p) => p.fit === 'High').length,
            quiet = running.list.filter((c) => !c.invites && !c.messages).length,
            count = (s: string) => data.campaigns.filter((c) => shownStatus(c) === s).length,
            next = data.campaigns
              .filter((c) => shownStatus(c) === 'scheduled')
              .map((c) => c.started_at!)
              .sort()[0],
            plural = (v: number, one: string, more = `${one}s`) =>
              `${n(v)} ${v === 1 ? one : more}`,
            actions = [
              strong && [
                'good',
                `${plural(strong, 'person', 'people')} with a high fit waiting for your answer`,
                '#inbox',
              ],
              todo.length && [
                'info',
                `${plural(todo.length, 'person', 'people')} to follow up in total`,
                '#inbox',
              ],
              quiet && [
                'warn',
                `${plural(quiet, 'running campaign')} without any invitation or message sent yet`,
                '#campaigns',
              ],
              next && [
                'info',
                `${plural(running.scheduled, 'scheduled campaign')}, the first on ${day(next)}`,
                '#campaigns',
              ],
              count('paused') && [
                'warn',
                `${plural(count('paused'), 'paused campaign')}`,
                '#campaigns',
              ],
              count('draft') && [
                'info',
                `${plural(count('draft'), 'draft')} to finish`,
                '#campaigns',
              ],
            ].filter((x): x is string[] => !!x),
            recent = [...people].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
          return (
            <div className="overview">
              <div className={`health ${state.ok ? 'ok' : 'warn'}`} role="status">
                <span>{state.text}</span>
                <a className="btn" href="#inbox">
                  View follow-ups
                </a>
              </div>
              <div className="kpis">
                <Kpi
                  value={n(running.list.length)}
                  label="Running campaigns"
                  sub={running.scheduled ? `${n(running.scheduled)} more scheduled` : 'active now'}
                  href="#campaigns"
                />
                <Kpi
                  value={running.success}
                  label="Success rate, running"
                  sub={
                    running.messages
                      ? `${plural(running.replies, 'reply', 'replies')} to ${plural(running.messages, 'message')}`
                      : 'no messages sent yet'
                  }
                  href="#summary"
                  tone={`tone-${rateTone(running.replies, running.messages, TARGET.replied)}`}
                />
                <Kpi
                  value={n(t.i)}
                  label="Invitations"
                  sub={`+${n(week.i)} in 7 days`}
                  href="#growth"
                />
                <Kpi
                  value={rate(t.a, t.i)}
                  label="Accepted"
                  sub={`${n(t.a)} of ${n(t.i)}`}
                  href="#summary"
                  tone={`tone-${rateTone(t.a, t.i, TARGET.accepted)}`}
                />
                <Kpi
                  value={n(t.r)}
                  label="Replies"
                  sub={`+${n(week.r)} in 7 days`}
                  href="#growth"
                />
                <Kpi
                  value={n(todo.length)}
                  label="To follow up"
                  sub={`replied in the last ${FOLLOW_UP_DAYS} days`}
                  href="#inbox"
                  tone="todo"
                />
              </div>
              {usage}
              <ResultDials list={data.campaigns} total={t} />
              <div className="two wide">
                <Panel
                  title="Daily activity"
                  action={
                    <Select label="Period" value={days} onChange={setDays} options={RANGES} />
                  }
                >
                  {data.daily.length ? (
                    <Lines
                      {...daySeries(data.daily, Number(days))}
                      label="Invitations, messages and replies per day"
                    />
                  ) : (
                    <Empty title="No activity yet" description="Sends and replies appear here." />
                  )}
                </Panel>
                <Panel title="Fit of the people who replied" action={<Hint>all campaigns</Hint>}>
                  <FitRing people={people} />
                </Panel>
              </div>
              <div className="two">
                <Panel
                  title="Running campaigns"
                  action={<Hint>success rate: replies per message</Hint>}
                >
                  <Leaders rows={successRows(running.list)} empty="No campaign is running." />
                </Panel>
                <Panel title="Top campaigns" action={<Hint>most replies, all time</Hint>}>
                  <Leaders rows={countRows(data.campaigns, 'replies')} empty="No replies yet." />
                </Panel>
              </div>
              <div className="two">
                <Panel title="Next best actions">
                  {actions.length ? (
                    <div className="actions-list">
                      {actions.map(([tone, text, href]) => (
                        <a key={text} href={href} className={tone}>
                          <i />
                          {text}
                        </a>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">Nothing needs you right now.</p>
                  )}
                </Panel>
                <Panel title="Recent activity" action={<Hint>latest replies</Hint>}>
                  <div className="feed">
                    {recent.map((p) => (
                      <div key={p.id}>
                        <span className={`rating ${(p.fit || 'none').toLowerCase()}`}>
                          {p.fit || '–'}
                        </span>
                        <strong>{p.name || p.slug}</strong>
                        <small>
                          {day(p.at)} · {p.campaign}
                        </small>
                        <a
                          href={profileUrl(p.slug)}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`LinkedIn profile of ${p.name || p.slug}`}
                        >
                          <ExternalLink size={14} />
                        </a>
                      </div>
                    ))}
                    {!recent.length && <p className="muted">No replies yet.</p>}
                  </div>
                </Panel>
              </div>
            </div>
          );
        }}
      </Gate>
    </>
  );
}

function Stage({
  tone,
  title,
  text,
  link,
  figures,
  children,
}: {
  tone: 'sky' | 'blue' | 'violet';
  title: string;
  text: string;
  link: [string, string];
  figures: [string, string, string?, Tone?][];
  children: ReactNode;
}) {
  return (
    <section className={`stage ${tone}`}>
      <header>
        <div>
          <h2>{title}</h2>
          <p>{text}</p>
        </div>
        <a className="btn" href={link[1]}>
          {link[0]}
        </a>
      </header>
      <div className="kpis">
        {figures.map(([value, label, sub, rated]) => (
          <div className={`kpi ${rated ? `tone-${rated}` : ''}`} key={label}>
            <strong>
              <Counting text={value} />
            </strong>
            <span>{label}</span>
            {sub && <small>{sub}</small>}
          </div>
        ))}
      </div>
      {children}
    </section>
  );
}

export function Summary({ navigate }: { navigate: (p: string) => void }) {
  const { people, reload } = useResults();
  return (
    <>
      <Heading title="Summary" description="Campaigns, invitations and conversations in detail.">
        <Button onClick={reload}>
          <RefreshCw size={15} />
          Refresh
        </Button>
      </Heading>
      <Gate>
        {(everything) => {
          const data = onScreen(everything),
            running = runningNow(data.campaigns),
            t = all(data.campaigns),
            today = sum(data.daily, daysAgo(1)),
            week = sum(data.daily, daysAgo(7)),
            common = inCommon(data.shared),
            todo = people.filter((p) => followUpStatus(p) === 'todo').length,
            rows = [
              ...running.list,
              ...data.campaigns.filter(
                (c) => !running.list.includes(c) && (c.invites || c.messages),
              ),
            ];
          return (
            <div className="overview">
              <Stage
                tone="sky"
                title="1 · Campaigns"
                text="What you run, and how many people it covers."
                link={['Manage campaigns', '#campaigns']}
                figures={[
                  [n(running.list.length), 'Running now', `of ${n(data.campaigns.length)}`],
                  [n(running.scheduled), 'Scheduled', 'start later'],
                  [
                    running.success,
                    'Success rate, running',
                    'replies per message',
                    rateTone(running.replies, running.messages, TARGET.replied),
                  ],
                  [n(t.people), 'People in campaigns'],
                  [n(t.active), 'In progress', 'contacted, no end yet'],
                ]}
              >
                <h3>
                  Success rate of the running campaigns <Hint>replies per message sent</Hint>
                </h3>
                <Leaders rows={successRows(running.list)} empty="No campaign is running." />
              </Stage>
              <Stage
                tone="blue"
                title="2 · Invitations"
                text="People you asked to connect, and who said yes."
                link={['See growth', '#growth']}
                figures={[
                  [n(t.i), 'Invitations sent'],
                  [n(week.i), 'In the last 7 days', `${n(today.i)} today`],
                  [
                    rate(t.a, t.i),
                    'Accepted',
                    `${n(t.a)} of ${n(t.i)}`,
                    rateTone(t.a, t.i, TARGET.accepted),
                  ],
                  [
                    common.average,
                    'People in common',
                    common.known ? `average of ${n(common.known)} invitations` : 'not known yet',
                  ],
                ]}
              >
                <h3>
                  Invitations per campaign <Hint>where your requests go</Hint>
                </h3>
                <Leaders
                  rows={countRows(data.campaigns, 'invites')}
                  empty="No invitations sent yet."
                />
              </Stage>
              <Stage
                tone="violet"
                title="3 · Conversations"
                text="Messages sent, and the people who answered."
                link={['Manage follow-ups', '#inbox']}
                figures={[
                  [n(t.m), 'Messages sent', `${n(week.m)} in the last 7 days`],
                  [n(t.r), 'Replies', `${n(week.r)} in the last 7 days`],
                  [
                    rate(t.r, t.m),
                    'Success rate, all campaigns',
                    'replies per message',
                    rateTone(t.r, t.m, TARGET.replied),
                  ],
                  [n(todo), 'To follow up', `replied in the last ${FOLLOW_UP_DAYS} days`],
                ]}
              >
                <div className="two">
                  <div>
                    <h3>
                      Replies per campaign <Hint>all time</Hint>
                    </h3>
                    <Leaders rows={countRows(data.campaigns, 'replies')} empty="No replies yet." />
                  </div>
                  <div>
                    <h3>
                      Daily activity <Hint>last 30 days</Hint>
                    </h3>
                    {data.daily.length > 0 && (
                      <Lines
                        {...daySeries(data.daily, 30)}
                        label="Invitations, messages and replies per day"
                      />
                    )}
                  </div>
                </div>
              </Stage>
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
              <Panel className="table-panel" title="">
                <div className="table-toolbar">
                  <strong>Campaign results, all time</strong>
                  <a className="text-btn" href="#campaigns">
                    See all {n(data.campaigns.length)}
                  </a>
                </div>
                <CampaignRows list={rows} shared={data.shared} navigate={navigate} compact />
              </Panel>
            </div>
          );
        }}
      </Gate>
    </>
  );
}

function Choice<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: [T, string][];
}) {
  return (
    <div className="choice" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} aria-pressed={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function Growth() {
  const [metric, setMetric] = useState<Metric>('m'),
    [grain, setGrain] = useState<Grain>('day');
  return (
    <>
      <Heading
        title="Growth"
        description="How your outreach builds up over time, by day, week and month."
      />
      <Gate>
        {(everything) => {
          const { daily } = onScreen(everything);
          if (!daily.length)
            return <Empty title="No activity yet" description="Sends and replies appear here." />;
          const points = growth(daily, metric, grain),
            f = growthFigures(points),
            line = LINES.find((l) => l.key === metric)!,
            what = line.name.toLowerCase(),
            lines = LINES.map((l) => growth(daily, l.key, grain));
          return (
            <div className="overview">
              <div className="row choices">
                <Choice
                  label="What to show"
                  value={metric}
                  onChange={setMetric}
                  options={LINES.map((l) => [l.key, l.name])}
                />
                <Choice
                  label="Period length"
                  value={grain}
                  onChange={setGrain}
                  options={[
                    ['day', 'Day'],
                    ['week', 'Week'],
                    ['month', 'Month'],
                  ]}
                />
              </div>
              <div className="kpis">
                {[
                  [n(f.total), `Total ${what}`, 'visible campaigns'],
                  [n(f.current), grain === 'day' ? 'Today' : `This ${grain}`, 'so far'],
                  [
                    f.change === null ? '–' : `${f.change > 0 ? '+' : ''}${f.change}%`,
                    `Against the ${grain} before`,
                    `was ${n(f.before)}`,
                  ],
                  [n(f.best?.count || 0), `Best ${grain}`, f.best?.label || ''],
                  [n(f.average), `Average per active ${grain}`, ''],
                ].map(([value, label, sub]) => (
                  <div className="kpi" key={label}>
                    <strong>
                      <Counting text={value} />
                    </strong>
                    <span>{label}</span>
                    <small>{sub}</small>
                  </div>
                ))}
              </div>
              <Panel title={`${line.name} per ${grain}`}>
                <Bars
                  labels={points.map((p) => p.label)}
                  series={{
                    name: line.name,
                    tone: line.tone,
                    values: points.map((p) => p.count),
                  }}
                  label={`${line.name} per ${grain}`}
                />
              </Panel>
              <Panel title="All three, side by side" action={<Hint>running totals</Hint>}>
                <Lines
                  labels={points.map((p) => p.label)}
                  series={LINES.map((l, x) => ({
                    name: l.name,
                    tone: l.tone,
                    values: lines[x].map((p) => p.total),
                  }))}
                  label="Running totals of invitations, messages and replies"
                />
              </Panel>
            </div>
          );
        }}
      </Gate>
    </>
  );
}

const VERDICT: Record<CampaignPersona['verdict'], [string, string, string]> = {
  // The colour of "Replies" comes from the rate itself.
  replies: ['tone-good', 'Replies', 'People in this role answer you.'],
  silent: [
    'tone-bad',
    'No reply yet',
    'Enough messages went out and nobody answered: try another text.',
  ],
  early: ['queued', 'Too early to tell', 'Too few messages so far to judge.'],
  waiting: ['queued', 'Not contacted yet', 'Nobody in this role was contacted yet.'],
};
const Chips = ({ list }: { list: Share[] }) => (
  <span>
    {list.map((x) => (
      <span className="chip" key={x.label}>
        {x.label} <b>{x.pct < 1 ? '<1' : x.pct}%</b>
      </span>
    ))}
  </span>
);

export function Personas() {
  const [rows, setRows] = useState<TitleRow[] | null>(),
    [error, setError] = useState('');
  useEffect(() => {
    let on = true;
    personaRows()
      .then((r) => on && setRows(r))
      .catch((e) => on && setError((e as Error).message));
    return () => {
      on = false;
    };
  }, []);
  return (
    <>
      <Heading
        title="Personas"
        description="The people in your campaigns, grouped by role, and who answers you."
      />
      {error ? (
        <div className="notice" role="alert">
          Personas could not be loaded: {error}
        </div>
      ) : rows === undefined ? (
        <div className="notice subtle">Building your personas…</div>
      ) : (
        <Gate>{(data) => <PersonaList rows={rows || []} campaigns={data.campaigns} />}</Gate>
      )}
    </>
  );
}
function PersonaList({ rows, campaigns }: { rows: TitleRow[]; campaigns: ResultCampaign[] }) {
  const d = useMemo(
    () => campaignPersonas(rows, new Map(campaigns.map((c) => [c.id, c.name]))),
    [rows, campaigns],
  );
  if (!d.personas.length)
    return (
      <Empty
        title="No personas yet"
        description="They appear once a campaign has at least three people with the same kind of job."
      />
    );
  return (
    <div className="overview">
      <div className="kpis">
        {[
          [n(d.personas.length), 'Personas', `${n(d.grouped)} of ${n(d.total)} people`],
          [n(d.reached), 'People contacted', `of ${n(d.total)}`],
          [n(d.replied), 'People who replied', `${d.success} per message`],
          [
            d.best?.name || '–',
            'Answers best',
            d.best ? rate(d.best.replied, d.best.messages) : 'too early to tell',
          ],
          [d.personas[0].name, 'Largest persona', `${d.personas[0].share}% of people`],
        ].map(([value, label, sub]) => (
          <div className={`kpi ${/^[\d–]/.test(value) ? '' : 'words'}`} key={label}>
            <strong>{value}</strong>
            <span>{label}</span>
            <small>{sub}</small>
          </div>
        ))}
      </div>
      {d.personas.map((p) => {
        const [fixed, title, text] = VERDICT[p.verdict],
          tone =
            p.verdict === 'replies'
              ? `tone-${rateTone(p.replied, p.messages, TARGET.replied)}`
              : fixed;
        return (
          <Panel
            key={p.name}
            title={p.name}
            className="persona"
            action={<Badge tone={tone}>{title}</Badge>}
          >
            <p className="muted">
              {n(p.people)} people · {p.share < 1 ? 'under 1' : p.share}%
            </p>
            <dl>
              <dt>Job titles</dt>
              <dd>
                <Chips list={p.titles} />
              </dd>
              <dt>Campaigns</dt>
              <dd>
                <Chips list={p.campaigns} />
              </dd>
              <dt>Profile</dt>
              <dd>{p.founders}% founders</dd>
            </dl>
            <p className="notice subtle">
              <strong>In Campaign:</strong> {n(p.reached)} contacted
              {p.invited > 0 && `, ${n(p.accepted)} of ${n(p.invited)} invitations accepted`}
              {p.messages > 0 &&
                `, ${n(p.replied)} replied to ${n(p.messages)} messages (${rate(p.replied, p.messages)})`}
              . {text}
            </p>
            {p.examples.length > 0 && (
              <details>
                <summary>Examples</summary>
                <ul>
                  {p.examples.map((x) => (
                    <li key={x.slug}>
                      <a href={profileUrl(x.slug)} target="_blank" rel="noreferrer">
                        {x.name}
                      </a>{' '}
                      · {[x.title, x.company].filter(Boolean).join(' at ')}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </Panel>
        );
      })}
      {d.untitled > 0 && (
        <p className="muted">{n(d.untitled)} people have no job title yet and are left out.</p>
      )}
    </div>
  );
}
