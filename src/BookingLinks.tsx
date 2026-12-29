import { useState } from 'react';
import { ExternalLink, Plus } from 'lucide-react';
import { type Data, uid } from './model';
import { type BookingLink, bookingKind, bookingRows, readBookingUrl } from './booking';
import { Badge, Button, Field, Panel } from './ui';

/** Asks each person who sends for the page where prospects book a time with them. */
export function BookingLinks({
  data,
  change,
  notify,
}: {
  data: Data;
  change: (fn: (d: Data) => Data) => void;
  notify: (s: string) => void;
}) {
  const saved = bookingRows(data);
  const [added, setAdded] = useState<BookingLink[]>([]);
  const blank = () => ({ id: uid(), name: '', url: '' });
  // Nobody yet: the first line is already open.
  const [first] = useState(blank);
  const extra = added.filter((a) => !saved.some((s) => s.id === a.id));
  const rows = [...saved, ...(saved.length || extra.length ? extra : [first])];
  const save = (row: BookingLink) => {
    change((d) => {
      const links = d.settings.bookingLinks || [];
      return {
        ...d,
        settings: {
          ...d.settings,
          bookingLinks: !row.url
            ? links.filter((b) => b.id !== row.id)
            : links.some((b) => b.id === row.id)
              ? links.map((b) => (b.id === row.id ? row : b))
              : [...links, row],
        },
      };
    });
    notify(row.url ? 'Booking link saved.' : 'Booking link removed.');
  };
  return (
    <Panel title="Booking link" className="booking-links">
      <p className="muted">
        Where can prospects book a time with you? Paste your link from Calendly, Google Calendar or
        any other calendar. Your messages can then end with it as the call to action.
      </p>
      {rows.map((row) => (
        <BookingRow
          key={row.id}
          row={row}
          sender={data.senders.some((s) => s.name === row.name)}
          onSave={save}
        />
      ))}
      <Button
        onClick={() => setAdded([...added, ...(rows.includes(first) ? [first] : []), blank()])}
      >
        <Plus size={15} />
        Add another person
      </Button>
    </Panel>
  );
}

function BookingRow({
  row,
  sender,
  onSave,
}: {
  row: BookingLink;
  sender: boolean;
  onSave: (row: BookingLink) => void;
}) {
  const [name, setName] = useState(row.name),
    [url, setUrl] = useState(row.url),
    [error, setError] = useState('');
  const unchanged = name.trim() === row.name && url.trim() === row.url;
  return (
    <form
      className="booking-row"
      onSubmit={(e) => {
        e.preventDefault();
        const read = url.trim() ? readBookingUrl(url) : { url: '' };
        if ('error' in read) return setError(read.error);
        setError('');
        setUrl(read.url);
        onSave({ id: row.id, name: name.trim(), url: read.url });
      }}
    >
      <div className="row spread">
        <strong>{row.name || 'New booking link'}</strong>
        <Badge tone={row.url ? 'connected' : 'paused'}>
          {row.url ? bookingKind(row.url) || 'Check this link' : 'Link missing'}
        </Badge>
      </div>
      {!sender && (
        <Field label="Whose link is it?" hint="Their name as on LinkedIn.">
          <input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      )}
      <Field label="Booking link">
        <input
          inputMode="url"
          required={!row.url}
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setError('');
          }}
          placeholder="https://calendly.com/name/meeting"
        />
      </Field>
      {error && (
        <p className="material-error" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        <Button type="submit" primary disabled={unchanged}>
          {row.url && !url.trim() ? 'Remove link' : 'Save link'}
        </Button>
        {row.url && unchanged && 'url' in readBookingUrl(row.url) && (
          <a href={row.url} target="_blank" rel="noreferrer">
            Open it to check <ExternalLink size={14} />
          </a>
        )}
      </div>
    </form>
  );
}
