import { useState } from 'react';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { commonColumns, Gate, Heading, n, PeopleLinks, useResults } from './Results';
import {
  buckets,
  inCommon,
  newYorkDay,
  rate,
  reportPeriod,
  sum,
  visible,
  type Bucket,
  type Period,
  type Report,
  type Results,
} from './results';
import { exportCsv } from './export';
import { Button, Empty, Panel } from './ui';
import { Rated } from './Graphs';
import { rateTone, TARGET } from './tone';

const METRICS = [
  ['r', 'Replies'],
  ['i', 'Invitations sent'],
  ['a', 'Invitations accepted'],
  ['m', 'Messages sent'],
] as const;
const at = (s: string) => new Date(`${s}T12:00:00`);
const short = (s: string) => at(s).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
const span = (from: string, to: string) =>
  from === to
    ? short(from)
    : from.slice(0, 7) === to.slice(0, 7)
      ? `${short(from)} to ${Number(to.slice(8))}`
      : `${short(from)} to ${short(to)}`;

function Bars({
  data,
  metric,
  kind,
}: {
  data: Bucket[];
  metric: 'i' | 'a' | 'm' | 'r';
  kind: Report;
}) {
  const max = Math.max(1, ...data.map((b) => b[metric]));
  return (
    <div
      className="report-bars"
      role="img"
      aria-label={data.map((b) => `${b.label}: ${b[metric]}`).join(', ')}
    >
      {data.map((b, x) => (
        <span key={b.key} title={`${b.label}: ${n(b[metric])}`}>
          <i style={{ height: `${(b[metric] / max) * 100}%` }} />
          <small>
            {kind === 'week'
              ? at(b.key).toLocaleDateString('en-US', { weekday: 'narrow' })
              : x % 7 === 0
                ? Number(b.key.slice(8))
                : ''}
          </small>
        </span>
      ))}
    </div>
  );
}

export default function Reports() {
  const [kind, setKind] = useState<Report>('week'),
    [chosen, setChosen] = useState<number | null>(null);
  const current = reportPeriod(kind, 0);
  // The last full week, and the month so far (last month on the 1st).
  const back = chosen ?? (kind === 'month' && current ? 0 : 1);
  const period = reportPeriod(kind, back) || reportPeriod(kind, 1)!;
  const pick = (k: Report) => {
    setKind(k);
    setChosen(null);
  };
  return (
    <>
      <Heading title="Reports" description="Weekly and monthly results of your own campaigns.">
        {null}
      </Heading>
      <div className="tabs">
        <button className={kind === 'week' ? 'active' : ''} onClick={() => pick('week')}>
          Weekly
        </button>
        <button className={kind === 'month' ? 'active' : ''} onClick={() => pick('month')}>
          Monthly
        </button>
      </div>
      <Gate>
        {(all) => {
          const data = visible(all);
          return (
            <Body
              data={data}
              kind={kind}
              period={period}
              earlier={
                data.daily.some((x) => x.d < period.from) ? () => setChosen(back + 1) : undefined
              }
              later={back > (current ? 0 : 1) ? () => setChosen(back - 1) : undefined}
            />
          );
        }}
      </Gate>
    </>
  );
}

function Body({
  data,
  kind,
  period,
  earlier,
  later,
}: {
  data: Results;
  kind: Report;
  period: Period;
  earlier?: () => void;
  later?: () => void;
}) {
  const { people } = useResults();
  const { from, to, prevFrom, prevTo, open } = period;
  const total = sum(data.daily, from, to),
    before = sum(data.daily, prevFrom, prevTo),
    common = inCommon(data.shared, from, to),
    days = buckets(data.daily, from, to);
  const rows = data.campaigns
    .map((c) => ({ c, t: sum(data.daily, from, to, c.id) }))
    .filter(({ t }) => t.i || t.a || t.m || t.r)
    .sort((x, y) => y.t.r - x.t.r || y.t.m + y.t.i - x.t.m - x.t.i);
  const replied = people
    .filter((p) => data.campaigns.some((c) => c.id === p.campaign_id))
    .filter((p) => newYorkDay(p.at) >= from && newYorkDay(p.at) <= to)
    .sort((x, y) => Number(x.done) - Number(y.done) || Date.parse(y.at) - Date.parse(x.at));
  const title = `${span(from, to)}, ${to.slice(0, 4)}`;
  return (
    <>
      <div className="report-period">
        <div>
          <h2>{title}</h2>
          <p className="muted">
            {open ? `This ${kind} so far, up to yesterday. ` : ''}Compared with{' '}
            {span(prevFrom, prevTo)}.
          </p>
        </div>
        <div className="row">
          <Button onClick={earlier} disabled={!earlier}>
            <ChevronLeft size={15} />
            Earlier
          </Button>
          <Button onClick={later} disabled={!later}>
            Later
            <ChevronRight size={15} />
          </Button>
          <Button
            disabled={!rows.length}
            onClick={() =>
              exportCsv(
                `campaign-report-${from}-${to}.csv`,
                rows.map(({ c, t }) => ({
                  campaign: c.name,
                  from,
                  to,
                  invitations: t.i,
                  ...commonColumns(inCommon(data.shared, from, to, c.id)),
                  accepted: t.a,
                  messages: t.m,
                  replies: t.r,
                })),
              )
            }
          >
            <Download size={15} />
            Export
          </Button>
        </div>
      </div>
      <div className="stats-grid">
        {METRICS.map(([k, label]) => {
          const change = total[k] - before[k];
          return (
            <div className={`stat-card report-card ${k === 'r' ? 'main' : ''}`} key={k}>
              <span className="stat-label">{label}</span>
              <strong>{n(total[k])}</strong>
              <small>
                {change
                  ? `${n(Math.abs(change))} ${change > 0 ? 'more' : 'fewer'} than before (${n(before[k])})`
                  : `Same as before (${n(before[k])})`}
              </small>
              <Bars data={days} metric={k} kind={kind} />
            </div>
          );
        })}
      </div>
      {total.i > 0 && (
        <p className="verdict">
          {common.known
            ? `People in common: ${common.average} per invitation on average, and ${common.withAny} of invitations went to someone who shares at least one. Known for ${n(common.known)} of ${n(total.i)} invitations.`
            : 'People in common: not recorded for the invitations of this period.'}
        </p>
      )}
      <Panel className="table-panel" title="">
        <div className="table-toolbar">
          <strong>By campaign</strong>
        </div>
        {rows.length ? (
          <div className="table-wrap">
            <table className="campaign-table results-table">
              <thead>
                <tr>
                  <th>Campaign</th>
                  <th className="num">Invitations</th>
                  <th className="num">In common</th>
                  <th className="num">Accepted</th>
                  {kind === 'month' && <th className="num">Accepted since it began</th>}
                  <th className="num">Messages</th>
                  <th className="num">Replies</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ c, t }) => (
                  <tr key={c.id}>
                    <td>
                      <a className="campaign-name" href={`#results/${c.id}`}>
                        <span>
                          <strong title={c.name}>{c.name}</strong>
                          <small>{c.sender}</small>
                        </span>
                      </a>
                    </td>
                    <td className="num">{n(t.i)}</td>
                    <td className="num">{inCommon(data.shared, from, to, c.id).average}</td>
                    <td className="num">{n(t.a)}</td>
                    {kind === 'month' && (
                      <td className="num">
                        <Rated
                          text={rate(c.accepted, c.invites)}
                          tone={rateTone(c.accepted, c.invites, TARGET.accepted)}
                          target={TARGET.accepted}
                        />
                      </td>
                    )}
                    <td className="num">{n(t.m)}</td>
                    <td className="num">{n(t.r)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th>Total</th>
                  <th className="num">{n(total.i)}</th>
                  <th className="num">{common.average}</th>
                  <th className="num">{n(total.a)}</th>
                  {kind === 'month' && <th />}
                  <th className="num">{n(total.m)}</th>
                  <th className="num">{n(total.r)}</th>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <Empty title="Nothing was sent" description="No campaign was active in this period." />
        )}
      </Panel>
      <br />
      <Panel title={`Who replied (${replied.length})`}>
        <PeopleLinks list={replied} />
        {!replied.length && (
          <Empty title="No replies" description="Nobody replied in this period." />
        )}
      </Panel>
      <p className="muted report-note">
        Days are New York days, and weeks run from Monday to Sunday. Acceptances and replies count
        on the day they arrive, even when the invitation or message went out earlier. Earlier
        campaigns sent with another tool are not included. “In common” is the average number of
        people the sender and the invited person both know, read when the invitation was prepared.
      </p>
    </>
  );
}
