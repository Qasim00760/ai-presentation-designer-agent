import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, FileText, Paperclip, X } from 'lucide-react';
import { api, clientId } from '../lib/api';
import { readMaterialFile } from '../lib/readFile';
import { ErrorNote, Field, Segmented, Spinner } from '../components/ui';
import ThemePicker from '../components/ThemePicker';
import { AgentList } from '../components/AgentPipeline';

const STARTERS = [
  {
    label: 'Funding pitch',
    prompt: 'A 10 minute pitch to a district education office asking them to fund solar power for rural schools, based on our pilot results.',
  },
  {
    label: 'Project update',
    prompt: 'A monthly project update for senior management: what we delivered, what is late and why, the risks, and what we need from them.',
  },
  {
    label: 'Class lecture',
    prompt: 'A 20 minute lecture for second year computer science students explaining how a neural network learns, with one worked example.',
  },
];

export default function NewDeck() {
  const navigate = useNavigate();
  const fileInput = useRef(null);
  const [themes, setThemes] = useState([]);
  const [health, setHealth] = useState(null);
  const [featured, setFeatured] = useState([]);
  const [form, setForm] = useState({ prompt: '', material: '', audience: '', length: 'standard', theme: '', images: 'photos' });
  const [files, setFiles] = useState([]);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.get('/api/themes').then((r) => setThemes(r.themes)).catch(() => {});
    api.get('/api/health').then(setHealth).catch(() => {});
    api.get('/api/decks?featured=1').then((r) => setFeatured(r.decks)).catch(() => {});
  }, []);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e?.target ? e.target.value : e }));

  async function addFiles(list) {
    setError(null);
    setReading(true);
    try {
      for (const file of list) {
        if (file.size > 8 * 1024 * 1024) throw new Error(`${file.name} is larger than 8 MB.`);
        const text = (await readMaterialFile(file)).trim();
        if (!text) throw new Error(`No text could be read from ${file.name}.`);
        setFiles((fs) => [...fs, { name: file.name, chars: text.length, text }]);
      }
    } catch (err) {
      setError(err);
    } finally {
      setReading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const material = [form.material.trim(), ...files.map((f) => `From ${f.name}:\n${f.text}`)].filter(Boolean).join('\n\n');
      const deck = await api.post('/api/decks', {
        prompt: form.prompt,
        material,
        clientId: clientId(),
        options: { audience: form.audience, length: form.length, theme: form.theme, images: form.images },
      });
      navigate(`/decks/${deck.id}`);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  const notReady = health && !health.ready;

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div>
        <div className="mb-6">
          <h1 className="text-[26px] font-semibold tracking-tight text-ink">Describe the talk. Get an editable PowerPoint.</h1>
          <p className="mt-1.5 max-w-2xl text-sm text-muted">
            Tell the agents what the presentation is for and give them your notes. They plan it, write it, draw the diagrams, pick the photos, lay out every slide on one grid, check it against a design standard and build a .pptx you can edit like any other.
          </p>
        </div>

        <form onSubmit={submit} className="card divide-y divide-line">
          <div className="space-y-5 p-5 sm:p-6">
            <Field label="What is the presentation for?" hint="Who is it for, what should they take away, and how long is the talk.">
              <textarea className="input min-h-[96px] resize-y" value={form.prompt} onChange={set('prompt')} placeholder="For example: a 10 minute update for our board on the new clinic opening, covering cost, timeline and the decisions we need from them." required minLength={15} />
            </Field>
            <div className="flex flex-wrap gap-2">
              {STARTERS.map((s) => (
                <button key={s.label} type="button" className="rounded-full border border-line px-3 py-1 text-xs font-medium text-ink-2 transition hover:border-gray-300 hover:bg-gray-50" onClick={() => setForm((f) => ({ ...f, prompt: s.prompt }))}>
                  {s.label}
                </button>
              ))}
            </div>

            <Field label="Your material" optional hint="Notes, figures, a report or an outline. The agents only use facts from here and from your description.">
              <textarea className="input min-h-[140px] resize-y font-[450]" value={form.material} onChange={set('material')} placeholder="Paste notes, numbers, quotes or a draft outline." />
            </Field>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="btn-secondary" onClick={() => fileInput.current?.click()} disabled={reading}>
                  {reading ? <Spinner /> : <Paperclip className="h-4 w-4" />} Attach a file
                </button>
                <span className="text-xs text-muted">PDF, TXT, MD or CSV. The text is read in your browser.</span>
                <input ref={fileInput} type="file" className="hidden" accept=".pdf,.txt,.md,.markdown,.csv" multiple onChange={(e) => addFiles([...e.target.files])} />
              </div>
              {files.length > 0 && (
                <ul className="mt-3 space-y-1.5">
                  {files.map((f, i) => (
                    <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                      <FileText className="h-4 w-4 text-muted" />
                      <span className="flex-1 truncate">{f.name}</span>
                      <span className="text-xs text-muted">{f.chars.toLocaleString()} characters</span>
                      <button type="button" className="text-muted hover:text-ink" aria-label={`Remove ${f.name}`} onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))}>
                        <X className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="grid gap-5 p-5 sm:grid-cols-2 sm:p-6">
            <Field label="Audience" optional>
              <input className="input" value={form.audience} onChange={set('audience')} placeholder="For example: hospital board, first year students" />
            </Field>
            <div className="space-y-4">
              <div>
                <span className="mb-1.5 block text-sm font-medium text-ink">Length</span>
                <Segmented
                  value={form.length}
                  onChange={set('length')}
                  options={[
                    { value: 'short', label: '5 to 7 slides' },
                    { value: 'standard', label: '8 to 11' },
                    { value: 'long', label: '12 to 15' },
                  ]}
                />
              </div>
              <div>
                <span className="mb-1.5 block text-sm font-medium text-ink">Photos</span>
                <Segmented
                  value={form.images}
                  onChange={set('images')}
                  options={[
                    { value: 'photos', label: 'Where they help' },
                    { value: 'none', label: 'No photos' },
                  ]}
                />
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-6">
            <span className="mb-3 block text-sm font-medium text-ink">Theme</span>
            {themes.length ? <ThemePicker themes={themes} value={form.theme} onChange={set('theme')} /> : <Spinner />}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 bg-gray-50/70 p-5 sm:px-6">
            <div className="max-w-md text-xs text-muted">
              {notReady ? 'The server has no language model key yet, so presentations cannot be made right now.' : 'A deck usually takes three to six minutes. You can leave this page open and watch each agent work.'}
            </div>
            <ErrorNote error={error} />
            <button type="submit" className="btn-primary px-5" disabled={busy || reading || notReady || form.prompt.trim().length < 15}>
              {busy ? <Spinner /> : null} Make the presentation <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </form>
      </div>

      <aside className="space-y-6">
        <div className="card p-5">
          <p className="label mb-3">How it works</p>
          <AgentList />
          <p className="mt-4 border-t border-line pt-4 text-xs leading-relaxed text-muted">
            The orchestrator checks each agent's work before the next one starts and sends weak work back with notes. The refinement agent keeps fixing the deck until every slide passes the design standard.
          </p>
        </div>
        {featured.length > 0 && (
          <div className="card p-5">
            <p className="label mb-3">Example presentations</p>
            <ul className="space-y-3">
              {featured.map((d) => (
                <li key={d.id}>
                  <Link to={`/decks/${d.id}`} className="group flex gap-3">
                    {d.summary?.cover ? <img src={d.summary.cover} alt="" className="h-12 w-[84px] shrink-0 rounded object-cover ring-1 ring-line" /> : <div className="h-12 w-[84px] shrink-0 rounded bg-gray-100" />}
                    <span className="text-sm font-medium leading-snug text-ink group-hover:text-brand">
                      {d.title}
                      <span className="block text-xs font-normal text-muted">{d.summary?.slides} slides</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </aside>
    </div>
  );
}
