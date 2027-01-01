// Daily campaign report: turns the numbers from campaign_engine_report() into the
// dashboard email. Pure functions only (no network, no database) so it can be tested.

export type Kpi = {
  invites: number;
  messages: number;
  accepted: number;
  replies: number;
  refused: number;
  ambiguous: number;
  contacted: number;
};
export type Report = {
  day: string;
  timezone: string;
  generated_at: string;
  engine: { sending_enabled: boolean; pilot_mode: boolean; allowlist: number };
  kpi: { today: Kpi; week: Kpi; total: Kpi };
  trend: { date: string; invites: number; messages: number; accepted: number; replies: number }[];
  campaigns: {
    name: string;
    status: string;
    started_at: string | null;
    contacts: number;
    waiting: number;
    invited: number;
    accepted: number;
    messaged: number;
    replied: number;
    finished: number;
    failed: number;
    sent_today: number;
    pending: number;
    next_at: string | null;
  }[];
  activity: {
    at: string;
    type: string;
    status: string;
    person: string;
    company: string | null;
    campaign: string | null;
    reason: string | null;
  }[];
  queue: { pending: number; overdue: number; next_at: string | null };
  errors: { person: string; type: string; error: string; campaign: string | null }[];
  senders: {
    label: string;
    status: string;
    paused_reason: string | null;
    invite_limit: number;
    message_limit: number;
    invites_today: number;
    messages_today: number;
  }[];
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const BLUE = '#0057a8';
const INK = '#1a2433';
const MUTED = '#667085';
const LINE = '#e4e7ec';
const GOOD = '#12805c';
const BAD = '#b42318';
const WARN = '#b54708';
const FONT = "font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;";

export const esc = (value: unknown) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
/** "2026-12-17" → "Dec 17", without any time-zone arithmetic. */
export const shortDay = (day: string) =>
  `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;
const percent = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((100 * part) / whole)}%` : '–';
const clock = (iso: string | null, timezone: string) =>
  iso
    ? new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(iso))
    : '–';
const dayAndClock = (iso: string | null, timezone: string) =>
  iso
    ? new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(iso))
    : '–';

/** Problems worth a line at the top of the report. Empty means a clean day. */
export function problems(r: Report): string[] {
  const out: string[] = [];
  if (!r.engine.sending_enabled)
    out.push('Sending is switched off. Nothing goes out until it is switched back on.');
  for (const s of r.senders)
    if (s.status !== 'active')
      out.push(
        `LinkedIn account "${s.label}" is ${s.status}${s.paused_reason ? `: ${s.paused_reason}` : ''}.`,
      );
  if (r.kpi.today.refused > 0) {
    const reasons = [
      ...new Set(
        r.activity.filter((a) => a.status === 'not_sent' && a.reason).map((a) => a.reason),
      ),
    ];
    out.push(
      `${plural(r.kpi.today.refused, 'send')} refused by LinkedIn today${reasons.length ? ` (${reasons.join(', ')})` : ' (reason not recorded)'}.`,
    );
  }
  if (r.kpi.total.ambiguous > 0)
    out.push(
      `${plural(r.kpi.total.ambiguous, 'send')} with an unknown outcome. Never retried automatically; to be checked on LinkedIn.`,
    );
  if (r.queue.overdue > 0)
    out.push(
      `${plural(r.queue.overdue, 'action')} more than 30 minutes late in running campaigns.`,
    );
  for (const e of r.errors.slice(0, 5))
    out.push(`${e.person}, ${e.type}: ${e.error}${e.campaign ? ` (${e.campaign})` : ''}.`);
  return out;
}

/** Gershon email subject standard: TOOL by Gershon.AI - CLIENT - What - Major elements. */
export function subject(r: Report, account = ''): string {
  // An account's name is typed by people: never let it break the line of the subject.
  const client = account.replace(/\s+/g, ' ').trim().slice(0, 80) || 'Gershon Consulting';
  const t = r.kpi.today;
  const parts = [
    plural(t.messages, 'message'),
    plural(t.invites, 'invitation'),
    plural(t.accepted, 'acceptance'),
    plural(t.replies, 'reply', 'replies'),
  ];
  const warn = problems(r).length ? `⚠ ${plural(problems(r).length, 'item')} to check · ` : '';
  return `Campaigns by Gershon.AI - ${client} - Daily report ${shortDay(r.day)} - ${warn}${parts.join(' · ')}`;
}

function tile(label: string, k: { today: number; week: number; total: number }, note: string) {
  return `<td width="25%" valign="top" style="padding:6px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:8px;background:#ffffff;"><tr><td style="padding:14px 14px 12px;${FONT}">
<div style="font-size:12px;color:${MUTED};">${esc(label)}</div>
<div style="font-size:30px;line-height:36px;font-weight:700;color:${INK};">${k.today}</div>
<div style="font-size:12px;color:${MUTED};">7 days: <b style="color:${INK};">${k.week}</b> · All: <b style="color:${INK};">${k.total}</b></div>
<div style="font-size:12px;color:${MUTED};padding-top:4px;">${esc(note)}</div>
</td></tr></table></td>`;
}

const head = (text: string) =>
  `<tr><td style="padding:22px 6px 8px;${FONT}font-size:15px;font-weight:700;color:${INK};">${esc(text)}</td></tr>`;
const th = (text: string, align = 'right') =>
  `<th align="${align}" style="padding:8px 10px;${FONT}font-size:11px;font-weight:600;color:${MUTED};border-bottom:1px solid ${LINE};text-transform:uppercase;">${esc(text)}</th>`;
const td = (html: string, align = 'right', extra = '') =>
  `<td align="${align}" style="padding:9px 10px;${FONT}font-size:13px;color:${INK};border-bottom:1px solid ${LINE};${extra}">${html}</td>`;
const box = (rows: string) =>
  `<tr><td style="padding:0 6px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:8px;background:#ffffff;">${rows}</table></td></tr>`;
const pill = (text: string, color: string) =>
  `<span style="display:inline-block;padding:2px 8px;border-radius:10px;border:1px solid ${color};color:${color};font-size:11px;font-weight:600;">${esc(text)}</span>`;
const STATUS: Record<string, [string, string]> = {
  running: ['Running', GOOD],
  paused: ['Paused', WARN],
  draft: ['Draft', MUTED],
  completed: ['Completed', BLUE],
};
const OUTCOME: Record<string, [string, string]> = {
  sent: ['Sent', GOOD],
  not_sent: ['Refused', BAD],
  ambiguous: ['Unknown', WARN],
  intent: ['In progress', MUTED],
};

/** The dashboard email. Table layout and inline styles only, so mail clients keep it. */
export function html(r: Report, options: { test?: boolean; account?: string } = {}): string {
  const { today, week, total } = r.kpi;
  const issues = problems(r);
  const pick = (key: 'invites' | 'messages' | 'accepted' | 'replies') => ({
    today: today[key],
    week: week[key],
    total: total[key],
  });
  const sender = r.senders
    .map(
      (s) =>
        `${esc(s.label)}: ${s.messages_today}/${s.message_limit} messages, ${s.invites_today}/${s.invite_limit} invitations today`,
    )
    .join(' · ');
  const peak = Math.max(1, ...r.trend.map((t) => t.invites + t.messages));
  const trend = r.trend
    .map((t) => {
      const sent = t.invites + t.messages;
      const width = Math.round((100 * sent) / peak);
      return `<tr>${td(esc(shortDay(t.date)), 'left', 'width:70px;')}${td(
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="${Math.max(width, 1)}%" style="background:${sent ? BLUE : LINE};height:10px;border-radius:3px;font-size:0;line-height:0;">&nbsp;</td><td style="font-size:0;line-height:0;">&nbsp;</td></tr></table>`,
        'left',
        'width:34%;',
      )}${td(String(t.invites))}${td(String(t.messages))}${td(String(t.accepted))}${td(String(t.replies))}</tr>`;
    })
    .join('');
  const campaigns = r.campaigns
    .map((c) => {
      const [label, color] = STATUS[c.status] || [c.status, MUTED];
      const reached = Math.max(c.invited, c.messaged);
      return `<tr>${td(
        `<div style="font-weight:600;">${esc(c.name)}</div><div style="padding-top:4px;">${pill(label, color)} <span style="font-size:12px;color:${MUTED};">${
          c.status === 'running' && c.pending
            ? `next action ${esc(clock(c.next_at, r.timezone))}`
            : c.started_at
              ? `started ${esc(dayAndClock(c.started_at, r.timezone))}`
              : 'not started'
        }</span></div>`,
        'left',
      )}${td(String(c.contacts))}${td(String(c.sent_today))}${td(String(c.invited))}${td(
        `${c.accepted} <span style="color:${MUTED};">${percent(c.accepted, c.invited)}</span>`,
      )}${td(String(c.messaged))}${td(`${c.replied} <span style="color:${MUTED};">${percent(c.replied, reached)}</span>`)}${td(String(c.waiting))}</tr>`;
    })
    .join('');
  const activity = r.activity
    .map((a) => {
      const [label, color] = OUTCOME[a.status] || [a.status, MUTED];
      return `<tr>${td(esc(clock(a.at, r.timezone)), 'left', 'white-space:nowrap;')}${td(
        `<b>${esc(a.person)}</b>${a.company ? ` <span style="color:${MUTED};">${esc(a.company)}</span>` : ''}`,
        'left',
      )}${td(a.type === 'invite' ? 'Invitation' : 'Message', 'left')}${td(pill(label, color), 'left')}</tr>`;
    })
    .join('');
  const noTracking = total.accepted === 0 && total.replies === 0;
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f6f9;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f9;"><tr><td align="center" style="padding:18px 8px;">
<table role="presentation" width="720" cellpadding="0" cellspacing="0" style="width:100%;max-width:720px;">
<tr><td style="padding:0 6px 4px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td bgcolor="${BLUE}" style="border-radius:8px;padding:18px 20px;${FONT}color:#ffffff;">
<div style="font-size:12px;opacity:.85;">Campaigns by Gershon.AI${options.account ? ` · ${esc(options.account)}` : ''}</div>
<div style="font-size:22px;font-weight:700;">Daily report, ${esc(shortDay(r.day))}</div>
<div style="font-size:13px;padding-top:6px;">Sending <b>${r.engine.sending_enabled ? 'ON' : 'OFF'}</b>${r.engine.pilot_mode && !options.account ? ` · Pilot mode (${r.engine.allowlist} approved names)` : ''}${sender ? ` · ${sender}` : ''}</div>
</td></tr></table></td></tr>
${
  issues.length
    ? `<tr><td style="padding:8px 6px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${BAD};border-radius:8px;background:#fff5f4;"><tr><td style="padding:12px 16px;${FONT}font-size:13px;color:${INK};"><div style="font-weight:700;color:${BAD};padding-bottom:4px;">⚠ To check (${issues.length})</div>${issues.map((i) => `<div style="padding:2px 0;">• ${esc(i)}</div>`).join('')}</td></tr></table></td></tr>`
    : `<tr><td style="padding:8px 6px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${GOOD};border-radius:8px;background:#f2faf6;"><tr><td style="padding:10px 16px;${FONT}font-size:13px;color:${GOOD};font-weight:600;">✓ Nothing to check today</td></tr></table></td></tr>`
}
<tr><td style="padding-top:8px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
${tile('Invitations sent', pick('invites'), `${today.refused} refused today`)}
${tile('Messages sent', pick('messages'), `${plural(total.contacted, 'person', 'people')} reached in all`)}
${tile('Invitations accepted', pick('accepted'), `Acceptance rate ${percent(total.accepted, total.invites)}`)}
${tile('Replies', pick('replies'), `Reply rate ${percent(total.replies, total.contacted)}`)}
</tr></table></td></tr>
${head('Campaigns')}
${box(`<tr>${th('Campaign', 'left')}${th('People')}${th('Sent today')}${th('Invited')}${th('Accepted')}${th('Messaged')}${th('Replied')}${th('Waiting')}</tr>${campaigns || `<tr>${td('No campaign yet', 'left')}</tr>`}`)}
${head('Last 7 days')}
${box(`<tr>${th('Day', 'left')}${th('Sent', 'left')}${th('Invitations')}${th('Messages')}${th('Accepted')}${th('Replies')}</tr>${trend}`)}
${head(`Today's sends (${r.activity.length})`)}
${box(activity || `<tr>${td('Nothing was sent today.', 'left')}</tr>`)}
<tr><td style="padding:16px 6px 0;${FONT}font-size:12px;color:${MUTED};line-height:18px;">
Queue: ${plural(r.queue.pending, 'action')} waiting in running campaigns${r.queue.next_at ? `, next at ${esc(clock(r.queue.next_at, r.timezone))}` : ''}. Times are New York time.<br>
${noTracking ? 'Acceptances and replies are not detected yet: they stay at 0 until reply detection (milestone M4) is live.<br>' : ''}
<a href="https://campaign.gershon.ai" style="color:${BLUE};">campaign.gershon.ai</a> · Sent weekdays at 5:30 PM New York${options.account ? ' · Change who receives it in Settings, Reports' : ''}${options.test ? ' · TEST' : ''}
</td></tr>
</table></td></tr></table></body></html>`;
}
