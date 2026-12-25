import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { teamInvite, teamList, teamRemove, teamSetRole } from './store';
import { inviteText, ROLES, type Teammate, type TeamRole } from './team';
import { Avatar, Badge, Button, Empty, Field, Modal, Panel, Select } from './ui';

const roleOptions = (['followup', 'full'] as const).map((value) => ({
  value,
  label: ROLES[value].label,
}));
const blank = { name: '', linkedin: '', email: '', role: 'followup' as TeamRole };

/** Settings > Team: give someone else access, as in Radar. */
export default function Team({
  workspace,
  notify,
}: {
  workspace: string;
  notify: (s: string) => void;
}) {
  const [list, setList] = useState<Teammate[] | null>(null),
    [form, setForm] = useState(blank),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [removing, setRemoving] = useState<Teammate | null>(null),
    [invitation, setInvitation] = useState('');
  const load = async () => {
    const next = (await teamList()) || [];
    setList(next);
    return next;
  };
  useEffect(() => {
    load().catch((e) => setError((e as Error).message));
  }, []);
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function copy(m: Teammate, done: string) {
    const text = inviteText(m, workspace, location.origin);
    try {
      await navigator.clipboard.writeText(text);
      notify(done);
    } catch {
      setInvitation(text);
    }
  }
  return (
    <div className="settings-layout">
      <Panel title="People with access">
        {error && (
          <div className="notice" role="alert">
            {error}
          </div>
        )}
        {list?.map((m) => (
          <div className="teammate" key={m.id}>
            <Avatar name={m.name} />
            <span className="grow">
              <strong>{m.name}</strong>{' '}
              <Badge tone={m.joined_at ? 'connected' : 'draft'}>
                {m.joined_at ? 'Signed in' : 'Invited'}
              </Badge>
              <small>
                {m.joined_as
                  ? `Signed in as ${m.joined_as}`
                  : m.email || 'Joins with a personal link'}
              </small>
              <a href={m.linkedin_url} target="_blank" rel="noreferrer">
                LinkedIn profile <ExternalLink size={12} />
              </a>
            </span>
            {m.me ? (
              <span className="muted">{ROLES[m.role].label} (you)</span>
            ) : (
              <span className="teammate-actions">
                <Select
                  label={`Access for ${m.name}`}
                  value={m.role}
                  onChange={(role) =>
                    run(async () => {
                      await teamSetRole(m.id, role as TeamRole);
                      await load();
                      notify('Access updated.');
                    })
                  }
                  options={roleOptions}
                />
                {m.token && (
                  <Button onClick={() => copy(m, 'Invitation copied. Paste it in a message.')}>
                    Copy invitation
                  </Button>
                )}
                <Button disabled={busy} onClick={() => setRemoving(m)}>
                  Remove
                </Button>
              </span>
            )}
          </div>
        ))}
        {list && !list.length && (
          <Empty
            title="Only you for now"
            description="Give someone access to help you follow up."
          />
        )}
        {!list && !error && <div className="notice subtle">Loading…</div>}
      </Panel>
      <Panel title="Give someone access">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const id = await teamInvite(form.name, form.linkedin, form.email, form.role);
              setForm(blank);
              const added = (await load()).find((m) => m.id === id);
              if (added)
                await copy(added, 'Access given. The invitation is copied: paste it in a message.');
            });
          }}
        >
          <Field label="Name">
            <input
              required
              maxLength={120}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </Field>
          <Field label="LinkedIn profile">
            <input
              required
              inputMode="url"
              placeholder="https://www.linkedin.com/in/…"
              value={form.linkedin}
              onChange={(e) => setForm({ ...form, linkedin: e.target.value })}
            />
          </Field>
          <Field label="LinkedIn email (optional)">
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </Field>
          <Field label="Access">
            <Select
              value={form.role}
              onChange={(role) => setForm({ ...form, role: role as TeamRole })}
              options={roleOptions}
            />
          </Field>
          <p className="muted">{ROLES[form.role].help}</p>
          <Button type="submit" primary disabled={busy}>
            Give access
          </Button>
        </form>
      </Panel>
      {removing && (
        <Modal title={`Remove ${removing.name}?`} onClose={() => setRemoving(null)}>
          <div className="modal-body">
            <p>They lose access at once. You can invite them again later.</p>
          </div>
          <div className="modal-foot">
            <Button onClick={() => setRemoving(null)}>Cancel</Button>
            <Button
              primary
              onClick={() => {
                const m = removing;
                setRemoving(null);
                run(async () => {
                  await teamRemove(m.id);
                  await load();
                  notify('Access removed.');
                });
              }}
            >
              Remove access
            </Button>
          </div>
        </Modal>
      )}
      {invitation && (
        <Modal title="Copy this invitation" onClose={() => setInvitation('')}>
          <div className="modal-body">
            <textarea readOnly rows={10} value={invitation} onFocus={(e) => e.target.select()} />
          </div>
        </Modal>
      )}
    </div>
  );
}
