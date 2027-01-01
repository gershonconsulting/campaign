import { useEffect, useMemo, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { type Data, usesRadar } from './model';
import type { KnowledgeEditor } from './Knowledge';
import { type Persona, suggestPersonas } from './personas';
import { type PersonaLeads, isLocal, personaLeads } from './store';
import { Button, Panel } from './ui';

/** Ideal customers proposed from the user's Sales Navigator leads. Nothing is used until the
 * user adds one, completes it and confirms it like any other section. */
export function PersonaSuggestions({
  data,
  editor,
  notify,
  onConnect,
}: {
  data: Data;
  editor: KnowledgeEditor;
  notify: (s: string) => void;
  onConnect: () => void;
}) {
  const wanted = usesRadar(data) && !isLocal;
  const [found, setFound] = useState<PersonaLeads | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (wanted)
      personaLeads()
        .then(setFound)
        .catch((e) => setError(`Your leads could not be read: ${e.message}`));
  }, [wanted]);
  const personas = useMemo(() => suggestPersonas(found?.leads || []), [found]);
  if (!wanted) return null;
  return (
    <Panel className="personas" title="Suggested from your Sales Navigator leads">
      {error ? (
        <p className="material-error" role="alert">
          {error}
        </p>
      ) : !found ? (
        <p role="status">Reading your leads…</p>
      ) : !found.connected ? (
        <>
          <p>
            Connect Radar and Campaign suggests ideal customers from the people LinkedIn recommends
            to you.
          </p>
          <Button onClick={onConnect}>Connect Radar</Button>
        </>
      ) : !personas.length ? (
        <p>
          {found.leads.length
            ? 'Your recommended leads have too little in common to suggest a customer.'
            : 'Radar has not read your recommended leads yet. In Radar, open Personas and press “Read them now”.'}
        </p>
      ) : (
        <>
          <p className="muted">
            From {found.leads.length} people LinkedIn recommends to you
            {found.at && `, read ${new Date(found.at).toLocaleDateString()}`}. Add the ones you
            really want, then correct them.
          </p>
          <PersonaRows personas={personas} editor={editor} notify={notify} />
        </>
      )}
    </Panel>
  );
}

export type PersonaRow = Pick<Persona, 'name' | 'description' | 'summary'> &
  Partial<Pick<Persona, 'people' | 'share'>>;
/** Suggested customers, each with its own Add. */
export function PersonaRows({
  personas,
  editor,
  notify,
}: {
  personas: PersonaRow[];
  editor: KnowledgeEditor;
  notify: (s: string) => void;
}) {
  return (
    <ul>
      {personas.map((p) => {
        const added = editor.k.icps.some((i) => i.name === p.name);
        return (
          <li key={p.name}>
            <div>
              <strong>{p.name}</strong>
              <span>{p.summary}</span>
              {!!p.people && (
                <small>
                  {p.people} people, {p.share}% of your leads
                </small>
              )}
            </div>
            <Button
              disabled={added}
              aria-label={`${added ? 'Added' : 'Add'} ${p.name}`}
              onClick={() => {
                editor.addIcp({ name: p.name, description: p.description });
                notify('Added to your ideal customers. Complete what is missing, then confirm it.');
              }}
            >
              {added ? <Check size={16} /> : <Plus size={16} />}
              {added ? 'Added' : 'Add'}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
