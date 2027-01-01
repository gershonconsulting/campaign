import { useEffect, useState } from 'react';
import { Sparkles, Users } from 'lucide-react';
import { type Data, usesRadar } from './model';
import type { KnowledgeEditor } from './Knowledge';
import { type PersonaRow, PersonaRows } from './PersonaSuggestions';
import { type PersonaLead, suggestPersonas } from './personas';
import { type LeadList, collectLeads, leadLists, personaLeads, writerAction } from './store';
import { Button, Field, Panel, Select } from './ui';

type Drafted = { name: string; description: string; why: string; group: number };

/** Collects the user's Sales Navigator leads and turns them into ideal customers to check.
 * Names never leave the server: only job, industry, company size and country are read. */
export function LeadPersonas({
  data,
  editor,
  notify,
  clientId,
  beforeRequest,
}: {
  data: Data;
  editor: KnowledgeEditor;
  notify: (s: string) => void;
  clientId: string;
  beforeRequest: () => Promise<unknown>;
}) {
  const [source, setSource] = useState('saved'),
    [url, setUrl] = useState(''),
    [lists, setLists] = useState<LeadList[]>([]),
    [recommended, setRecommended] = useState<PersonaLead[]>([]),
    [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [note, setNote] = useState(''),
    [personas, setPersonas] = useState<PersonaRow[]>([]);
  const radar = usesRadar(data);
  useEffect(() => {
    // Both only add choices: without them, all saved leads can still be collected.
    leadLists()
      .then((r) => setLists(r.lists))
      .catch(() => {});
    if (radar)
      personaLeads()
        .then((r) => {
          if (!r?.leads.length) return;
          setRecommended(r.leads);
          setSource((s) => (s === 'saved' ? 'radar' : s));
        })
        .catch(() => {});
  }, [radar]);

  async function suggest(leads: PersonaLead[]) {
    const groups = suggestPersonas(leads);
    setPersonas(groups);
    setBusy('Writing your ideal customers from them. This can take a minute…');
    try {
      await beforeRequest();
      const { personas: drafted } = (await writerAction('draft-personas', {
        clientId,
        groups: groups.map(({ name, people, description }) => ({ name, people, description })),
      })) as { personas: Drafted[] };
      setPersonas(
        drafted.map((p) => {
          const g = groups[p.group - 1];
          return {
            name: p.name,
            description: p.description,
            summary: p.why,
            people: g?.people,
            share: g?.share,
          };
        }),
      );
    } catch (e) {
      // The groups found in the leads stay: they can be added and completed by hand.
      setError(`They could not be completed for you: ${(e as Error).message}`);
    }
  }
  async function run(read: () => Promise<{ leads: PersonaLead[]; total: number }>) {
    setBusy('Reading your leads…');
    setError('');
    setNote('');
    setPersonas([]);
    try {
      const { leads, total } = await read();
      if (!leads.length)
        setNote('Nobody is in there yet. Choose another list, or start from your website.');
      else {
        setNote(
          `${leads.length.toLocaleString('en-US')} leads read${total > leads.length ? ` of ${total.toLocaleString('en-US')}` : ''}. Add the customers you really want, then check them below.`,
        );
        await suggest(leads);
      }
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy('');
  }
  const collect = () =>
    run(async () =>
      source === 'radar'
        ? { leads: recommended, total: recommended.length }
        : collectLeads(
            source === 'url' ? { url } : source === 'saved' ? {} : { list: source.slice(5) },
          ),
    );
  return (
    <Panel className="personas" title="From your Sales Navigator leads">
      <p className="muted">
        Campaign looks at who your leads are and writes the kinds of customers they have in common.
        It reads jobs, industries, company sizes and countries, and contacts nobody.
      </p>
      <form
        className="lead-source"
        onSubmit={(e) => {
          e.preventDefault();
          void collect();
        }}
      >
        <Field label="Which leads?">
          <Select
            label="Which leads?"
            value={source}
            onChange={setSource}
            options={[
              ...(recommended.length
                ? [{ value: 'radar', label: `Recommended to you (${recommended.length})` }]
                : []),
              { value: 'saved', label: 'All my saved leads' },
              ...lists.map((l) => ({ value: `list:${l.id}`, label: `${l.name} (${l.count})` })),
              { value: 'url', label: 'A search or list I paste' },
            ]}
          />
        </Field>
        {source === 'url' && (
          <Field label="Sales Navigator address">
            <input
              required
              inputMode="url"
              placeholder="https://www.linkedin.com/sales/search/people?…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </Field>
        )}
        <div className="row">
          <Button type="submit" primary disabled={!!busy}>
            <Users size={16} />
            Collect my leads
          </Button>
          <Button
            disabled={!!busy}
            onClick={() => {
              setError('');
              setNote('');
              void suggest([]).finally(() => setBusy(''));
            }}
          >
            <Sparkles size={16} />
            Suggest from my website only
          </Button>
        </div>
      </form>
      {note && <p>{note}</p>}
      {busy && <p role="status">{busy}</p>}
      {error && (
        <p className="material-error" role="alert">
          {error}
        </p>
      )}
      {!!personas.length && <PersonaRows personas={personas} editor={editor} notify={notify} />}
    </Panel>
  );
}
