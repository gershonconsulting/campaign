import { useEffect, useState } from 'react';
import { readConversation, RetryLater } from './store';
import type { FollowUp } from './results';
import type { Line } from './team';
import { Empty, Modal } from './ui';

/** One conversation, read from LinkedIn when opened and forgotten when closed. */
export default function Conversation({
  person,
  onClose,
}: {
  person: FollowUp;
  onClose: () => void;
}) {
  const [lines, setLines] = useState<Line[] | null>(null),
    [error, setError] = useState(''),
    [wait, setWait] = useState(false);
  useEffect(() => {
    let on = true,
      timer: ReturnType<typeof setTimeout>;
    const load = (tries: number) =>
      readConversation(person)
        .then((r) => on && (setLines(r), setWait(false)))
        .catch((e) => {
          if (!on) return;
          if (e instanceof RetryLater && tries < 5) {
            setWait(true);
            timer = setTimeout(() => load(tries + 1), e.seconds * 1000);
          } else setError((e as Error).message);
        });
    load(0);
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [person.source, person.id]);
  return (
    <Modal title={person.name || 'Conversation'} onClose={onClose} wide>
      <div className="modal-body conversation" aria-live="polite">
        {error ? (
          <div className="notice" role="alert">
            {error}
          </div>
        ) : !lines ? (
          <div className="notice subtle">
            {wait
              ? 'LinkedIn is busy. Trying again in a few seconds…'
              : 'Reading the conversation on LinkedIn…'}
          </div>
        ) : lines.length ? (
          <ol>
            {lines.map((l, i) => (
              <li key={i} className={l.mine ? 'mine' : ''}>
                <small>
                  {l.mine ? 'Sent from your account' : person.name} ·{' '}
                  {new Date(l.at).toLocaleString(undefined, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </small>
                {l.text && <p>{l.text}</p>}
                {l.files > 0 && (
                  <small>
                    {l.files === 1 ? '1 attachment' : `${l.files} attachments`}, on LinkedIn only
                  </small>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <Empty title="No conversation found" description="LinkedIn returned no messages." />
        )}
      </div>
      <div className="modal-foot">
        <small className="muted">Read only. Shown live from LinkedIn, never saved.</small>
      </div>
    </Modal>
  );
}
