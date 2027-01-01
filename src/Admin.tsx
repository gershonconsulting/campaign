import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { type AdminInfo, ROLE_LABEL, campaignLine, linkedInOf, persons, totals } from './admin';
import { AdminInvitationUsage } from './InviteUsage';
import { rate } from './results';
import { adminAccounts } from './store';
import { Avatar, Badge, Button, Panel } from './ui';

const day = (v: string | null) =>
  v
    ? new Date(v).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : '–';
const n = (v: number) => v.toLocaleString();

/** Every account and its users. The server answers the platform administrator only. */
export default function Admin() {
  const [info, setInfo] = useState<AdminInfo | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    try {
      setInfo(await adminAccounts());
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => void load(), []);
  const t = info && totals(info.accounts);
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Admin</h1>
          <p>Every account on Campaign, its users and its results. Only you can see this page.</p>
        </div>
        <Button onClick={load} disabled={busy}>
          <RefreshCw size={15} />
          Refresh
        </Button>
      </div>
      {error && (
        <div className="notice" role="alert">
          The accounts could not be read: {error}
        </div>
      )}
      {!info && !error && <p role="status">Reading the accounts…</p>}
      {info && t && (
        <>
          <div className="stats-grid">
            {[
              ['Users', n(t.people), `${n(t.signedIn)} signed in · ${n(t.accounts)} accounts`],
              [
                'Campaigns in place',
                n(t.campaigns),
                `${n(t.running)} running · ${n(t.scheduled)} scheduled`,
              ],
              [
                'Invitations sent',
                n(t.invites),
                `${n(t.accepted)} accepted (${rate(t.accepted, t.invites)})`,
              ],
              [
                'Messages sent',
                n(t.messages),
                `${n(t.replies)} replies (${rate(t.replies, t.messages)})`,
              ],
            ].map(([label, value, sub]) => (
              <div className="stat-card" key={label}>
                <span className="stat-label">{label}</span>
                <strong>{value}</strong>
                <small>{sub}</small>
              </div>
            ))}
          </div>
          <Panel title="Accounts" className="admin-panel">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Account</th>
                    <th className="num">Campaigns</th>
                    <th className="num">Running</th>
                    <th className="num">People</th>
                    <th className="num">Invitations</th>
                    <th className="num">Accepted</th>
                    <th className="num">Messages</th>
                    <th className="num">Replies</th>
                    <th>Last sent</th>
                  </tr>
                </thead>
                <tbody>
                  {info.accounts.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <strong>{a.name}</strong>
                        <small>{a.stopped ? 'Sending stopped' : 'Sending allowed'}</small>
                      </td>
                      <td className="num">
                        {n(a.campaigns.total)}
                        <small>{campaignLine(a.campaigns)}</small>
                      </td>
                      <td className="num">{n(a.campaigns.running)}</td>
                      <td className="num">{n(a.contacts)}</td>
                      <td className="num">{n(a.invites)}</td>
                      <td className="num">
                        {n(a.accepted)}
                        <small>{rate(a.accepted, a.invites)}</small>
                      </td>
                      <td className="num">{n(a.messages)}</td>
                      <td className="num">
                        {n(a.replies)}
                        <small>{rate(a.replies, a.messages)}</small>
                      </td>
                      <td>{day(a.last_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <AdminInvitationUsage />
          <Panel title="Users" className="admin-panel">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Account</th>
                    <th>Sign-in</th>
                    <th>Last sign-in</th>
                    <th>Last seen</th>
                    <th>LinkedIn</th>
                  </tr>
                </thead>
                <tbody>
                  {info.accounts.flatMap((a) =>
                    persons(a.users).map((p) => {
                      const linkedin = linkedInOf(p, a);
                      return (
                        <tr key={`${a.id} ${p.name} ${p.emails}`}>
                          <td>
                            <span className="campaign-name">
                              <Avatar name={p.name || p.emails[0] || '?'} small />
                              <span>
                                <strong>{p.name || 'Name not known yet'}</strong>
                                {p.emails.map((e) => (
                                  <small key={e}>{e}</small>
                                ))}
                              </span>
                            </span>
                          </td>
                          <td>
                            {a.name}
                            <small>{ROLE_LABEL[p.role] || p.role}</small>
                          </td>
                          <td>
                            <Badge tone={p.signed_in ? 'connected' : 'draft'}>
                              {p.signed_in ? 'Signed in' : 'Invitation not used'}
                            </Badge>
                            {!p.signed_in && <small>Access created {day(p.invited_at)}</small>}
                          </td>
                          <td>{day(p.last_sign_in_at)}</td>
                          <td>{day(p.last_seen_at)}</td>
                          <td>
                            <Badge tone={linkedin.tone}>{linkedin.label}</Badge>
                          </td>
                        </tr>
                      );
                    }),
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
          <p className="muted">
            Numbers count only what Campaign sent, without hidden campaigns. “Invitation not used”
            means that the person has not signed in; Campaign does not know if the invitation email
            was sent.
          </p>
        </>
      )}
    </>
  );
}
