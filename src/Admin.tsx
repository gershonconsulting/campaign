import { useEffect, useRef, useState } from 'react';
import { ChevronRight, ExternalLink, Mail, RefreshCw, Send, UserPlus } from 'lucide-react';
import {
  type AdminAccount,
  type AdminCampaign,
  type AdminInfo,
  type Invitation,
  type Language,
  type Person,
  ROLE_LABEL,
  campaignLine,
  invitationText,
  linkedInOf,
  persons,
  totals,
} from './admin';
import { Rated } from './Graphs';
import { AdminInvitationUsage } from './InviteUsage';
import { rateTone, TARGET } from './tone';
import { STATUS_LABEL, rate } from './results';
import {
  adminAccounts,
  adminCampaigns,
  adminInvitation,
  adminInvitationEmail,
  adminInvite,
  inviteReady,
  sendInvitation,
} from './store';
import { ROLES, type TeamRole } from './team';
import { Avatar, Badge, Button, Empty, Field, Modal, Panel, Select } from './ui';

const day = (v: string | null) =>
  v
    ? new Date(v).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : '–';
const n = (v: number) => v.toLocaleString();
type Form = {
  workspace: string;
  account: string;
  name: string;
  linkedin: string;
  email: string;
  role: TeamRole;
};
const blank: Form = {
  workspace: '',
  account: '',
  name: '',
  linkedin: '',
  email: '',
  role: 'full',
};
const scrollTo = (id: string) =>
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

/** Every account and its users. The server answers the platform administrator only. */
export default function Admin({ notify }: { notify: (s: string) => void }) {
  const [info, setInfo] = useState<AdminInfo | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [form, setForm] = useState<Form | null>(null),
    [inviting, setInviting] = useState(''),
    [open, setOpen] = useState('');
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
  const t = info && totals(info.accounts),
    opened = info?.accounts.find((a) => a.id === open),
    invited = info?.accounts.find((a) => a.users.some((u) => u.invitation === inviting));
  /** People given access by email only have no personal link yet: the form creates one. */
  const invite = (p: Person, a: AdminAccount) =>
    p.invitation
      ? setInviting(p.invitation)
      : setForm({ ...blank, workspace: a.id, name: p.name || '', email: p.emails[0] || '' });
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Admin</h1>
          <p>Every account on Campaign, its users and its results. Only you can see this page.</p>
        </div>
        <div className="row">
          <Button onClick={load} disabled={busy}>
            <RefreshCw size={15} />
            Refresh
          </Button>
          <Button primary disabled={!info} onClick={() => setForm(blank)}>
            <UserPlus size={16} />
            Send an invitation
          </Button>
        </div>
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
            {(
              [
                [
                  'Users',
                  n(t.people),
                  `${n(t.signedIn)} signed in · ${n(t.accounts)} accounts`,
                  'admin-users',
                ],
                [
                  'Campaigns in place',
                  n(t.campaigns),
                  `${n(t.running)} running · ${n(t.scheduled)} scheduled`,
                  'admin-accounts',
                ],
                [
                  'Invitations sent',
                  n(t.invites),
                  `${n(t.accepted)} accepted (${rate(t.accepted, t.invites)})`,
                  'admin-accounts',
                ],
                [
                  'Messages sent',
                  n(t.messages),
                  `${n(t.replies)} replies (${rate(t.replies, t.messages)})`,
                  'admin-accounts',
                ],
              ] as const
            ).map(([label, value, sub, target]) => (
              <button
                type="button"
                className="stat-card admin-card"
                key={label}
                onClick={() => scrollTo(target)}
              >
                <span className="stat-label">{label}</span>
                <strong>{value}</strong>
                <small>{sub}</small>
              </button>
            ))}
          </div>
          <div id="admin-users">
            <Panel title="Users" className="admin-panel">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Account</th>
                      <th>Sign-in</th>
                      <th>Last seen</th>
                      <th>LinkedIn</th>
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {info.accounts.flatMap((a) =>
                      persons(a.users).map((p) => (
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
                            <button className="text-btn" onClick={() => setOpen(a.id)}>
                              {a.name}
                            </button>
                            <small>{ROLE_LABEL[p.role] || p.role}</small>
                          </td>
                          <td>
                            <SignIn person={p} />
                          </td>
                          <td>{day(p.last_seen_at)}</td>
                          <td>
                            <LinkedIn person={p} account={a} />
                          </td>
                          <td>
                            <PersonAction person={p} onInvite={() => invite(p, a)} />
                          </td>
                        </tr>
                      )),
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>
          <div id="admin-accounts">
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
                      <th>
                        <span className="sr-only">Open</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {info.accounts.map((a) => (
                      <tr key={a.id} className="clickable" onClick={() => setOpen(a.id)}>
                        <td>
                          <button
                            className="text-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpen(a.id);
                            }}
                          >
                            {a.name}
                          </button>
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
                          <small>
                            <Rated
                              text={rate(a.accepted, a.invites)}
                              tone={rateTone(a.accepted, a.invites, TARGET.accepted)}
                              target={TARGET.accepted}
                            />
                          </small>
                        </td>
                        <td className="num">{n(a.messages)}</td>
                        <td className="num">
                          {n(a.replies)}
                          <small>
                            <Rated
                              text={rate(a.replies, a.messages)}
                              tone={rateTone(a.replies, a.messages, TARGET.replied)}
                              target={TARGET.replied}
                            />
                          </small>
                        </td>
                        <td>{day(a.last_at)}</td>
                        <td>
                          <ChevronRight size={16} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>
          <AdminInvitationUsage />
          <p className="muted">Numbers count only what Campaign sent, without hidden campaigns.</p>
        </>
      )}
      {opened && !form && !inviting && (
        <Account
          account={opened}
          onClose={() => setOpen('')}
          onInvite={(p) => invite(p, opened)}
          onNew={() => setForm({ ...blank, workspace: opened.id })}
        />
      )}
      {form && info && (
        <NewPerson
          start={form}
          accounts={info.accounts}
          onClose={() => setForm(null)}
          onCreated={async (id) => {
            // Shown in the list first, so the invitation is never lost if the window is closed.
            await load();
            setForm(null);
            setInviting(id);
          }}
        />
      )}
      {inviting && (
        <Invite
          id={inviting}
          campaigns={invited?.campaigns.total || 0}
          notify={notify}
          onClose={() => setInviting('')}
          onSent={() => {
            setInviting('');
            void load();
          }}
        />
      )}
    </>
  );
}

function SignIn({ person: p }: { person: Person }) {
  if (p.signed_in) return <Badge tone="connected">Signed in</Badge>;
  return (
    <>
      <Badge tone={p.invite_sent_at ? 'paused' : 'draft'}>
        {p.invite_sent_at ? 'Invited' : 'Not invited yet'}
      </Badge>
      <small>
        {p.invite_sent_at
          ? `Email sent ${day(p.invite_sent_at)}`
          : `Access created ${day(p.invited_at)}`}
      </small>
    </>
  );
}

function LinkedIn({ person: p, account }: { person: Person; account: AdminAccount }) {
  const state = linkedInOf(p, account);
  return (
    <>
      <Badge tone={state.tone}>{state.label}</Badge>
      {p.linkedin_url && (
        <small>
          <a href={p.linkedin_url} target="_blank" rel="noreferrer">
            {p.linkedin_url.includes('/search/') ? 'Find profile' : 'Profile'}{' '}
            <ExternalLink size={11} />
          </a>
        </small>
      )}
    </>
  );
}

/** What can be done for this person now: invite them, or write to them. */
function PersonAction({ person: p, onInvite }: { person: Person; onInvite: () => void }) {
  if (!p.signed_in)
    return (
      <Button onClick={onInvite}>
        <Send size={14} />
        {p.invite_sent_at ? 'Send again' : 'Send invitation'}
      </Button>
    );
  return p.emails[0] && p.role !== 'owner' ? (
    <a className="btn" href={`mailto:${encodeURIComponent(p.emails[0])}`}>
      <Mail size={14} />
      Write
    </a>
  ) : null;
}

/** One account: its people and its campaigns, with the messages of each. */
function Account({
  account: a,
  onClose,
  onInvite,
  onNew,
}: {
  account: AdminAccount;
  onClose: () => void;
  onInvite: (p: Person) => void;
  onNew: () => void;
}) {
  const [list, setList] = useState<AdminCampaign[] | null>(null),
    [error, setError] = useState(''),
    [reading, setReading] = useState('');
  useEffect(() => {
    adminCampaigns(a.id)
      .then((r) => setList(r || []))
      .catch((e) => setError((e as Error).message));
  }, [a.id]);
  return (
    <Modal title={a.name} onClose={onClose} wide>
      <div className="modal-body">
        {persons(a.users).map((p) => (
          <div className="teammate" key={`${p.name} ${p.emails}`}>
            <Avatar name={p.name || p.emails[0] || '?'} />
            <span className="grow">
              <strong>{p.name || p.emails[0]}</strong> <SignIn person={p} />
            </span>
            <PersonAction person={p} onInvite={() => onInvite(p)} />
          </div>
        ))}
        <h3 className="admin-sub">Campaigns</h3>
        {error && (
          <div className="notice" role="alert">
            The campaigns could not be read: {error}
          </div>
        )}
        {!list && !error && <p role="status">Reading the campaigns…</p>}
        {list && !list.length && (
          <Empty title="No campaign yet" description="They appear here once one is created." />
        )}
        {list?.map((c) => (
          <div className="admin-campaign" key={c.id}>
            <div className="row spread">
              <span>
                <strong>{c.name}</strong>
                <small>
                  {n(c.contacts)} people · {n(c.invites)} invitations · {n(c.messages)} messages ·{' '}
                  {n(c.replies)} replies
                </small>
              </span>
              <span className="row">
                <Badge tone={c.status}>{STATUS_LABEL[c.status] || c.status}</Badge>
                <button
                  className="text-btn"
                  aria-expanded={reading === c.id}
                  onClick={() => setReading(reading === c.id ? '' : c.id)}
                >
                  {reading === c.id ? 'Hide messages' : 'Read messages'}
                </button>
                {a.mine && (
                  <a className="text-btn" href={`#${c.engine ? 'results' : 'campaigns'}/${c.id}`}>
                    Open <ChevronRight size={14} />
                  </a>
                )}
              </span>
            </div>
            {reading === c.id &&
              (c.steps.length ? (
                c.steps.map((s, i) => (
                  <div className="admin-step" key={i}>
                    <small>{s.type === 'invite' ? 'Invitation' : 'Message'}</small>
                    <p>{s.text || 'No text'}</p>
                  </div>
                ))
              ) : (
                <p className="muted">No message written yet.</p>
              ))}
          </div>
        ))}
      </div>
      <div className="modal-foot">
        <Button onClick={onClose}>Close</Button>
        <Button primary onClick={onNew}>
          <UserPlus size={16} />
          Invite someone to this account
        </Button>
      </div>
    </Modal>
  );
}

/** A new person, in an account that exists or a new one. The email comes at the next step. */
function NewPerson({
  start,
  accounts,
  onClose,
  onCreated,
}: {
  start: Form;
  accounts: AdminAccount[];
  onClose: () => void;
  onCreated: (id: string) => Promise<void>;
}) {
  const [form, setForm] = useState({
      ...start,
      workspace: start.workspace || accounts[0]?.id || '',
    }),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const set = (patch: Partial<Form>) => setForm({ ...form, ...patch });
  return (
    <Modal title="Send an invitation" onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            await onCreated((await adminInvite(form))!);
          } catch (x) {
            setError((x as Error).message);
            setBusy(false);
          }
        }}
      >
        <div className="modal-body">
          {error && (
            <div className="notice" role="alert">
              {error}
            </div>
          )}
          <Field label="Account">
            <Select
              value={form.workspace}
              onChange={(workspace) => set({ workspace })}
              options={[
                ...accounts.map((a) => ({ value: a.id, label: a.name })),
                { value: '', label: 'New account…' },
              ]}
            />
          </Field>
          {!form.workspace && (
            <Field label="Name of the new account">
              <input
                required
                maxLength={120}
                value={form.account}
                onChange={(e) => set({ account: e.target.value })}
              />
            </Field>
          )}
          <Field label="Name">
            <input
              required
              maxLength={120}
              value={form.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </Field>
          <Field label="Email">
            <input
              required
              type="email"
              value={form.email}
              onChange={(e) => set({ email: e.target.value })}
            />
          </Field>
          <Field label="LinkedIn profile">
            <input
              required
              inputMode="url"
              placeholder="https://www.linkedin.com/in/…"
              value={form.linkedin}
              onChange={(e) => set({ linkedin: e.target.value })}
            />
          </Field>
          <Field label="Access">
            <Select
              value={form.role}
              onChange={(role) => set({ role: role as TeamRole })}
              options={(['full', 'followup'] as const).map((value) => ({
                value,
                label: ROLES[value].label,
              }))}
            />
          </Field>
        </div>
        <div className="modal-foot">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" primary disabled={busy}>
            Write the invitation
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** The invitation as it will be sent. Nothing leaves before Send is pressed. */
function Invite({
  id,
  campaigns,
  notify,
  onClose,
  onSent,
}: {
  id: string;
  campaigns: number;
  notify: (s: string) => void;
  onClose: () => void;
  onSent: () => void;
}) {
  const [person, setPerson] = useState<Invitation | null>(null),
    [canSend, setCanSend] = useState<boolean | null>(null),
    [lang, setLang] = useState<Language>('en'),
    [email, setEmail] = useState(''),
    [subject, setSubject] = useState(''),
    [text, setText] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const attempt = useRef(crypto.randomUUID());
  const write = (p: Invitation, l: Language) => {
    const next = invitationText(p, campaigns, location.origin, l);
    setLang(l);
    setSubject(next.subject);
    setText(next.text);
  };
  useEffect(() => {
    inviteReady().then(setCanSend);
    adminInvitation(id)
      .then((p) => {
        if (!p) return setError('This person has already signed in.');
        setPerson(p);
        setEmail(p.email || '');
        write(p, 'en');
      })
      .catch((e) => setError((e as Error).message));
  }, [id]);
  async function send() {
    setBusy(true);
    setError('');
    try {
      if (email.trim().toLowerCase() !== person!.email) {
        await adminInvitationEmail(id, email);
        setPerson({ ...person!, email: email.trim().toLowerCase() });
      }
      await sendInvitation({ id, subject, text, attempt: attempt.current });
      notify(`Invitation sent to ${person!.name}.`);
      onSent();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal title={person ? `Invite ${person.name}` : 'Invitation'} onClose={onClose} wide>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <div className="modal-body">
          {error && (
            <div className="notice" role="alert">
              {error}
            </div>
          )}
          {canSend === false && (
            <div className="notice">
              Campaign cannot send emails yet. Copy the invitation and send it from your mailbox.
            </div>
          )}
          {person && (
            <>
              <Field label="To">
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </Field>
              <Field label="Language">
                <Select
                  value={lang}
                  onChange={(l) => write(person, l as Language)}
                  options={[
                    { value: 'en', label: 'English' },
                    { value: 'fr', label: 'French' },
                  ]}
                />
              </Field>
              <Field label="Subject">
                <input
                  required
                  maxLength={200}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                />
              </Field>
              <Field label="Message">
                <textarea
                  required
                  rows={14}
                  maxLength={5000}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              </Field>
            </>
          )}
        </div>
        <div className="modal-foot">
          <Button onClick={onClose}>Cancel</Button>
          <span className="row">
            <Button
              disabled={!person}
              onClick={() =>
                navigator.clipboard.writeText(text).then(
                  () => notify('Invitation copied.'),
                  () => setError('It could not be copied. Select the text and copy it.'),
                )
              }
            >
              Copy
            </Button>
            <Button type="submit" primary disabled={!person || !canSend || busy}>
              <Send size={15} />
              {busy ? 'Sending…' : 'Send invitation'}
            </Button>
          </span>
        </div>
      </form>
    </Modal>
  );
}
