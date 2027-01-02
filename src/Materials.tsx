import { useCallback, useEffect, useState } from 'react';
import { ClipboardPaste, FileText, Sparkles, Trash2, Upload } from 'lucide-react';
import {
  type MaterialInfo,
  addMaterial,
  isLocal,
  materials,
  removeMaterial,
  writerAction,
} from './store';
import { cleanText, fileText, materialTypes } from './materialText';
import type { KnowledgeDraft } from './knowledge';
import { Button, Field, Panel } from './ui';

/** Where the user drops brochures, decks and texts, and has the empty sections drafted. */
export function Materials({
  clientId,
  beforeRequest,
  onDraft,
}: {
  clientId: string;
  beforeRequest: () => Promise<unknown>;
  onDraft: (d: KnowledgeDraft) => void;
}) {
  const [docs, setDocs] = useState<MaterialInfo[]>([]);
  const [busy, setBusy] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const [paste, setPaste] = useState<{ name: string; body: string } | null>(null);
  const load = useCallback(
    () =>
      materials(clientId)
        .then(setDocs)
        .catch((e) => setErrors([`The material could not be loaded: ${e.message}`])),
    [clientId],
  );
  useEffect(() => {
    void load();
  }, [load]);
  async function addFiles(files: File[]) {
    const failed: string[] = [];
    setErrors([]);
    for (const file of files) {
      setBusy(`Reading ${file.name}…`);
      try {
        await addMaterial(clientId, file.name.slice(0, 160), await fileText(file));
      } catch (e) {
        failed.push(`${file.name}: ${(e as Error).message}`);
      }
    }
    setErrors(failed);
    await load();
    setBusy('');
  }
  async function run(label: string, work: () => Promise<unknown>) {
    setBusy(label);
    setErrors([]);
    try {
      await work();
    } catch (e) {
      setErrors([(e as Error).message]);
    }
    setBusy('');
  }
  return (
    <Panel title="Marketing material">
      <p className="muted material-intro">
        Your deck, brochure, website text or case studies. Messages are written from these and from
        the sections you confirm. Only the text is kept, not the file.
      </p>
      <div
        className={`upload-zone material-drop ${over ? 'over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (!busy) void addFiles([...e.dataTransfer.files]);
        }}
      >
        <Upload size={24} />
        <strong>Drop your files here</strong>
        <p>PDF, Word, PowerPoint or text</p>
        <input
          type="file"
          multiple
          aria-label="Add marketing material"
          accept={materialTypes}
          disabled={!!busy}
          onChange={(e) => {
            const files = [...(e.target.files || [])];
            e.target.value = '';
            void addFiles(files);
          }}
        />
      </div>
      {docs.length > 0 && (
        <ul className="material-list">
          {docs.map((m) => (
            <li key={m.id}>
              <FileText size={17} />
              <span>
                <strong>{m.name}</strong>
                <small>{m.chars.toLocaleString('en-US')} characters</small>
              </span>
              <button
                className="icon-btn danger"
                aria-label={`Remove ${m.name}`}
                disabled={!!busy}
                onClick={() =>
                  run('Removing…', async () => {
                    await removeMaterial(m.id);
                    await load();
                  })
                }
              >
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {paste && (
        <form
          className="material-paste"
          onSubmit={(e) => {
            e.preventDefault();
            void run('Adding…', async () => {
              await addMaterial(clientId, paste.name.trim(), cleanText(paste.body));
              setPaste(null);
              await load();
            });
          }}
        >
          <Field label="Name">
            <input
              required
              maxLength={160}
              placeholder="Website home page"
              value={paste.name}
              onChange={(e) => setPaste({ ...paste, name: e.target.value })}
            />
          </Field>
          <Field label="Text">
            <textarea
              required
              rows={6}
              value={paste.body}
              onChange={(e) => setPaste({ ...paste, body: e.target.value })}
            />
          </Field>
          <div className="row">
            <Button type="submit" primary disabled={!!busy}>
              Add text
            </Button>
            <Button onClick={() => setPaste(null)}>Cancel</Button>
          </div>
        </form>
      )}
      <div className="row material-actions">
        {!paste && (
          <Button onClick={() => setPaste({ name: '', body: '' })} disabled={!!busy}>
            <ClipboardPaste size={16} />
            Paste text
          </Button>
        )}
        <Button
          disabled={!!busy || !docs.length || isLocal}
          title={isLocal ? 'Sign in to use this' : 'Fills empty sections only'}
          onClick={() =>
            run('Reading your material. This can take a minute…', async () => {
              await beforeRequest();
              const { draft } = await writerAction('draft-knowledge', { clientId });
              onDraft(draft);
            })
          }
        >
          <Sparkles size={16} />
          Draft empty sections from this
        </Button>
      </div>
      {busy && <p role="status">{busy}</p>}
      {errors.map((e) => (
        <p className="material-error" role="alert" key={e}>
          {e}
        </p>
      ))}
    </Panel>
  );
}
