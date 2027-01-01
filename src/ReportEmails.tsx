import { useState } from 'react';
import { Mail, Plus, Trash2 } from 'lucide-react';
import type { Data } from './model';
import { addReportEmail, maxReportEmails } from './onboarding';
import { Button, Field } from './ui';

/** Who receives the account's daily report. Shown in onboarding and in Settings > Reports. */
export function ReportEmails({
  data,
  change,
}: {
  data: Data;
  change: (fn: (d: Data) => Data) => void;
}) {
  const [email, setEmail] = useState(''),
    [error, setError] = useState('');
  const list = data.settings.reportEmails || [];
  const save = (reportEmails: string[]) =>
    change((d) => ({
      ...d,
      // Giving the first address is asking for the report; without any there is nobody to send to.
      settings: {
        ...d.settings,
        reportEmails,
        digest: reportEmails.length ? d.settings.digest || !list.length : d.settings.digest,
      },
    }));
  return (
    <div className="report-emails">
      {!!list.length && (
        <ul className="material-list">
          {list.map((e) => (
            <li key={e}>
              <Mail size={17} />
              <span>
                <strong>{e}</strong>
              </span>
              <button
                type="button"
                className="icon-btn danger"
                aria-label={`Remove ${e}`}
                onClick={() => save(list.filter((x) => x !== e))}
              >
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {list.length < maxReportEmails && (
        <form
          onSubmit={(ev) => {
            ev.preventDefault();
            const r = addReportEmail(list, email);
            if ('error' in r) return setError(r.error);
            save(r.list);
            setEmail('');
            setError('');
          }}
        >
          <Field label={list.length ? 'Add another email' : 'Email'}>
            <input
              type="email"
              required
              maxLength={200}
              placeholder="you@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Button type="submit" disabled={!email.trim()}>
            <Plus size={16} />
            Add
          </Button>
        </form>
      )}
      {error && (
        <p className="material-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
