import { useEffect, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, CircleCheck, CircleAlert, ImageIcon, Workflow } from 'lucide-react';
import { api } from '../lib/api';
import { clock, plural, timeAgo } from '../lib/format';
import { Badge, Empty, Modal, Spinner } from './ui';

const AGENT_NAME = {
  orchestrator: 'Orchestrator',
  content: 'Content',
  diagram: 'Diagram',
  image: 'Image',
  design: 'Design',
  refinement: 'Refinement',
  export: 'Export',
};

const KIND_TONE = { decision: 'green', review: 'amber', fix: 'blue', warn: 'amber', error: 'red', info: 'gray' };
const KIND_LABEL = { decision: 'Approved', review: 'Sent back', fix: 'Fixed', warn: 'Note', error: 'Error', info: 'Update' };

function Details({ details }) {
  const lines = [];
  for (const [key, value] of Object.entries(details || {})) {
    if (Array.isArray(value)) {
      for (const v of value) {
        if (typeof v === 'string') lines.push(v);
        else if (v && typeof v === 'object') lines.push([v.slide, v.problem, v.instruction].filter(Boolean).join(': '));
      }
    } else if (typeof value === 'string') lines.push(`${key.replace(/_/g, ' ')}: ${value}`);
  }
  if (!lines.length) return null;
  return (
    <ul className="mt-2 space-y-1 border-l-2 border-line pl-3 text-xs text-ink-2">
      {lines.map((l, i) => (
        <li key={i}>{l}</li>
      ))}
    </ul>
  );
}

/** Everything the agents did, newest last, with the orchestrator's reviews and the fixes made. */
export function ActivityLog({ log }) {
  const [open, setOpen] = useState({});
  if (!log?.length) return <p className="text-sm text-muted">Nothing yet.</p>;
  return (
    <ol className="space-y-3">
      {log.map((e, i) => {
        const has = e.details && Object.keys(e.details).length > 0;
        return (
          <li key={i} className="relative pl-4">
            <span className="absolute left-0 top-1.5 h-2 w-2 rounded-full bg-gray-300" />
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-xs font-semibold text-ink">{AGENT_NAME[e.agent] || e.agent}</span>
              {e.kind !== 'info' && (
                <Badge tone={KIND_TONE[e.kind]} dot={false}>
                  {KIND_LABEL[e.kind]}
                </Badge>
              )}
              <span className="text-[11px] text-muted">{clock(e.at)}</span>
            </div>
            <p className="mt-0.5 text-sm leading-snug text-ink-2">{e.message}</p>
            {has && (
              <button type="button" className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline" onClick={() => setOpen((o) => ({ ...o, [i]: !o[i] }))}>
                <ChevronDown className={`h-3 w-3 transition ${open[i] ? 'rotate-180' : ''}`} /> {open[i] ? 'Hide details' : 'Show details'}
              </button>
            )}
            {open[i] && <Details details={e.details} />}
          </li>
        );
      })}
    </ol>
  );
}

/** Large slide preview with previous and next, opened from the slide grid. */
export function SlideViewer({ urls, index, onClose, onChange }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'ArrowRight') onChange(Math.min(urls.length - 1, index + 1));
      if (e.key === 'ArrowLeft') onChange(Math.max(0, index - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, urls.length, onChange]);
  return (
    <Modal open={index !== null} onClose={onClose} label="Slide preview">
      {index !== null && (
        <div>
          <img src={urls[index]} alt={`Slide ${index + 1}`} className="w-full rounded-lg bg-white shadow-2xl" />
          <div className="mt-3 flex items-center justify-between text-sm text-white/80">
            <button type="button" className="inline-flex items-center gap-1 hover:text-white disabled:opacity-40" disabled={index === 0} onClick={() => onChange(index - 1)}>
              <ChevronLeft className="h-4 w-4" /> Previous
            </button>
            <span>
              Slide {index + 1} of {urls.length}
            </span>
            <button type="button" className="inline-flex items-center gap-1 hover:text-white disabled:opacity-40" disabled={index === urls.length - 1} onClick={() => onChange(index + 1)}>
              Next <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function SlideGrid({ deck, onOpen }) {
  const urls = deck.previews?.urls || [];
  if (!urls.length) {
    const count = deck.slides?.length || deck.brief?.slide_count || 8;
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className="aspect-[16/9] animate-pulse rounded-lg bg-gray-100" />
        ))}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {urls.map((u, i) => {
        const id = deck.previews.slideIds?.[i];
        return (
          <button key={u} type="button" onClick={() => onOpen(i)} className="group text-left">
            <img src={u} alt={`Slide ${i + 1}`} loading="lazy" className="aspect-[16/9] w-full rounded-lg bg-white object-cover shadow-sm ring-1 ring-line transition group-hover:ring-2 group-hover:ring-brand/40" />
            <span className="mt-1.5 flex items-center justify-between text-xs text-muted">
              <span>Slide {i + 1}</span>
              <span>{deck.layouts?.[id]?.replace('_', ' ')}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function PlanTab({ deck }) {
  const b = deck.brief;
  if (!b) return <Empty title="The orchestrator is still planning" />;
  return (
    <div className="space-y-6 text-sm">
      <div className="grid gap-4 sm:grid-cols-2">
        <Fact label="Purpose" value={b.purpose} />
        <Fact label="Audience" value={b.audience} />
        <Fact label="Tone" value={b.tone} />
        <Fact label="Theme" value={deck.theme?.name} />
      </div>
      <ListBlock title="Key messages" items={b.key_messages} />
      <ListBlock title="Facts that must appear" items={b.must_include} />
      {b.missing_info?.length > 0 && <ListBlock title="Not given, so the agents will not invent it" items={b.missing_info} />}
      <div>
        <p className="label mb-2">Planned outline</p>
        <ol className="space-y-1.5">
          {b.outline.map((o, i) => (
            <li key={i} className="flex gap-3">
              <span className="w-5 shrink-0 text-right text-muted">{i + 1}</span>
              <span>
                <span className="font-medium text-ink">{o.idea}</span>
                <span className="ml-2 text-xs text-muted">{o.purpose}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>
      {b.visual_plan && <Fact label="Visual plan" value={b.visual_plan} />}
    </div>
  );
}

function Fact({ label, value }) {
  return (
    <div>
      <p className="label mb-1">{label}</p>
      <p className="text-ink-2">{value || 'Not set'}</p>
    </div>
  );
}

function ListBlock({ title, items }) {
  if (!items?.length) return null;
  return (
    <div>
      <p className="label mb-2">{title}</p>
      <ul className="list-disc space-y-1 pl-5 text-ink-2">
        {items.map((m, i) => (
          <li key={i}>{m}</li>
        ))}
      </ul>
    </div>
  );
}

export function ContentTab({ deck }) {
  const slides = deck.slides || [];
  return (
    <div className="space-y-6">
      {deck.reviews?.length > 0 && (
        <div>
          <p className="label mb-2">Orchestrator reviews of the draft</p>
          <ol className="space-y-3">
            {deck.reviews.map((r, i) => (
              <li key={i} className="rounded-lg border border-line p-3">
                <div className="flex items-center gap-2 text-sm font-medium">
                  {r.approved ? <CircleCheck className="h-4 w-4 text-emerald-600" /> : <CircleAlert className="h-4 w-4 text-amber-600" />}
                  Draft {r.round + 1}: {r.approved ? 'approved' : `sent back with ${plural(r.notes.length, 'note')}`}
                </div>
                {r.summary && <p className="mt-1 text-sm text-muted">{r.summary}</p>}
                {r.notes?.length > 0 && (
                  <ul className="mt-2 space-y-1 text-sm text-ink-2">
                    {r.notes.map((n, j) => (
                      <li key={j}>
                        <span className="font-medium">{n.slide || 'Deck'}:</span> {n.problem} {n.instruction}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
      <div>
        <p className="label mb-2">Slide content {deck.status === 'done' ? '(final)' : '(current draft)'}</p>
        {!slides.length ? (
          <p className="text-sm text-muted">The content agent has not written the draft yet.</p>
        ) : (
          <ol className="divide-y divide-line rounded-lg border border-line">
            {slides.map((s) => (
              <li key={s.id} className="p-3 text-sm">
                <div className="flex items-center gap-2">
                  <span className="w-8 text-xs text-muted">{s.id}</span>
                  <span className="font-medium text-ink">{s.title}</span>
                  <span className="ml-auto text-xs text-muted">{s.type}</span>
                </div>
                <div className="ml-10 mt-1 space-y-0.5 text-ink-2">
                  {s.subtitle && <p>{s.subtitle}</p>}
                  {s.bullets?.map((b, i) => (
                    <p key={i}>- {b}</p>
                  ))}
                  {s.stats?.map((x, i) => (
                    <p key={i}>
                      <span className="font-medium">{x.value}</span> {x.label}
                    </p>
                  ))}
                  {s.columns?.map((c, i) => (
                    <p key={i}>
                      <span className="font-medium">{c.heading}:</span> {c.bullets?.join('; ')}
                    </p>
                  ))}
                  {s.quote && <p>"{s.quote.text}" {s.quote.attribution}</p>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

export function VisualsTab({ deck }) {
  const diagrams = Object.entries(deck.diagrams || {});
  const images = Object.entries(deck.images || {});
  return (
    <div className="space-y-8">
      <div>
        <p className="label mb-3">Diagrams</p>
        {!diagrams.length ? (
          <Empty icon={Workflow} title="No diagrams" text={deck.stage && ['plan', 'content', 'content_review', 'content_revise'].includes(deck.stage) ? 'The diagram agent has not started yet.' : 'The diagram agent decided no slide needs one.'} />
        ) : (
          <div className="space-y-4">
            {diagrams.map(([id, d]) => (
              <div key={id} className="grid gap-4 rounded-lg border border-line p-4 md:grid-cols-2">
                <div>
                  <p className="text-sm font-medium text-ink">
                    Slide {id}: {d.kind}
                  </p>
                  <p className="mt-1 text-sm text-muted">{d.why}</p>
                  <pre className="code mt-3">{d.code}</pre>
                </div>
                {d.previewUrl && <img src={d.previewUrl} alt={`Diagram for ${id}`} className="w-full self-center rounded-md bg-white" />}
              </div>
            ))}
          </div>
        )}
      </div>
      <div>
        <p className="label mb-3">Photos</p>
        {!images.length ? (
          <Empty icon={ImageIcon} title="No photos" text="The image agent adds photos only where they help the slide." />
        ) : (
          <div className="space-y-4">
            {images.map(([id, img]) => (
              <div key={id} className="rounded-lg border border-line p-4">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium text-ink">Slide {id}</span>
                  <Badge dot={false}>{img.role === 'full' ? 'Full slide' : img.role === 'cover' ? 'Cover' : 'Beside the text'}</Badge>
                  {img.chosen?.judgedBy && <span className="text-xs text-muted">Agent {img.chosen.judgedBy}</span>}
                </div>
                {img.chosen ? (
                  <p className="mt-1 text-sm text-muted">
                    {img.chosen.reason} Photo by{' '}
                    <a className="underline hover:text-ink" href={img.chosen.photographerUrl || img.chosen.pageUrl} target="_blank" rel="noreferrer">
                      {img.chosen.photographer || 'unknown'}
                    </a>{' '}
                    on {img.chosen.source}.
                  </p>
                ) : (
                  <p className="mt-1 text-sm text-muted">{img.note}</p>
                )}
                {img.considered?.length > 0 && (
                  <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {img.considered.map((c) => (
                      <figure key={c.id} className={`overflow-hidden rounded-md ring-1 ${c.id === img.chosen?.id ? 'ring-2 ring-emerald-500' : 'ring-line'}`}>
                        {c.thumbUrl && <img src={c.thumbUrl} alt="" className="aspect-[4/3] w-full object-cover" loading="lazy" />}
                        <figcaption className="px-1.5 py-1 text-[11px] text-muted">
                          {c.id === img.chosen?.id ? 'Picked, ' : ''}score {c.score}
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const STANDARD = [
  ['One layout system', (c) => `${c.layouts.length} layouts on one 12 column grid, same title position`],
  ['Two font families at most', (c) => c.fonts.join(' and ')],
  ['Three font sizes', (c) => c.sizes.map((s) => `${Math.round(parseFloat(s) * 0.75)} pt`).join(', ')],
  ['Five body lines at most', (c) => `Busiest slide has ${c.maxBodyLines}`],
  ['Sharp photos', (c) => (c.photos ? `${c.photos} photos, lowest ${c.minSharpness}x pixels for their size` : 'No photos')],
  ['Diagrams in the deck colors', (c) => (c.diagrams ? `${c.diagrams} diagrams drawn with the theme` : 'No diagrams')],
];

export function QualityTab({ deck }) {
  const r = deck.refinement;
  const v = deck.export?.verification;
  if (!r) return <Empty title="The refinement agent has not started yet" />;
  return (
    <div className="space-y-6">
      {r.finalChecks && (
        <div>
          <p className="label mb-2">Design standard</p>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {STANDARD.map(([name, fn]) => (
              <li key={name} className="flex items-start gap-3 px-3 py-2.5 text-sm">
                <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <span className="w-48 shrink-0 font-medium text-ink">{name}</span>
                <span className="text-ink-2">{fn(r.finalChecks)}</span>
              </li>
            ))}
          </ul>
          {r.open?.length > 0 && (
            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <p className="font-medium">Left open after refinement</p>
              <ul className="mt-1 list-disc pl-5">
                {r.open.map((o, i) => (
                  <li key={i}>{o}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <div>
        <p className="label mb-2">Refinement passes</p>
        <ol className="space-y-3">
          {r.passes.map((p) => (
            <li key={p.pass} className="rounded-lg border border-line p-3 text-sm">
              <div className="flex items-center gap-2 font-medium text-ink">
                Pass {p.pass}
                {p.approved ? <Badge tone="green">Approved</Badge> : <Badge tone="blue">{plural(p.fixes.length, 'fix', 'fixes')}</Badge>}
                {p.looked && <span className="text-xs font-normal text-muted">Looked at the rendered slides</span>}
              </div>
              {p.reasoning && <p className="mt-1 text-ink-2">{p.reasoning}</p>}
              {p.found?.length > 0 && (
                <div className="mt-2">
                  <p className="text-xs font-medium text-muted">Found</p>
                  <ul className="mt-0.5 space-y-0.5 text-ink-2">
                    {p.found.map((f, i) => (
                      <li key={i}>
                        <span className="font-medium">{f.slide || 'Deck'}:</span> {f.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {p.fixes?.length > 0 && (
                <div className="mt-2">
                  <p className="text-xs font-medium text-muted">Fixed</p>
                  <ul className="mt-0.5 space-y-0.5 text-ink-2">
                    {p.fixes.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                </div>
              )}
            </li>
          ))}
        </ol>
      </div>
      {v && (
        <div>
          <p className="label mb-2">Export check</p>
          <div className={`rounded-lg border p-3 text-sm ${v.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
            The export agent opened the finished file and found {v.placed} of {v.checked} elements at their exact designed position and size: {v.textBoxes} editable text boxes and {v.pictures} pictures.
            {v.problems?.length > 0 && (
              <ul className="mt-2 list-disc pl-5">
                {v.problems.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function VersionsTab({ deck }) {
  const [versions, setVersions] = useState(null);
  const [busy, setBusy] = useState(null);
  const [result, setResult] = useState({});
  useEffect(() => {
    api.get(`/api/decks/${deck.id}/versions`).then((r) => setVersions(r.versions)).catch(() => setVersions([]));
  }, [deck.id, deck.version]);
  async function rebuild(v) {
    setBusy(v);
    try {
      const r = await api.post(`/api/decks/${deck.id}/versions/${v}/rebuild`);
      setResult((x) => ({ ...x, [v]: r }));
    } catch (err) {
      setResult((x) => ({ ...x, [v]: { error: err.message } }));
    } finally {
      setBusy(null);
    }
  }
  if (!versions) return <Spinner />;
  if (!versions.length) return <Empty title="No versions yet" text="A copy of the slide description is saved after design and after every refinement pass." />;
  return (
    <div>
      <p className="mb-3 text-sm text-muted">A copy of the structured slide description is kept for every version, so the file can always be rebuilt.</p>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {versions.map((v) => (
          <li key={v.version} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
            <span className="w-24 font-medium text-ink">Version {v.version}</span>
            <span className="flex-1 text-muted">
              After {v.stage}, {timeAgo(v.created_at)}
            </span>
            <a className="btn-ghost px-2 py-1 text-xs" href={`/api/decks/${deck.id}/versions/${v.version}`} target="_blank" rel="noreferrer">
              Description JSON
            </a>
            {result[v.version]?.url ? (
              <a className="btn-secondary px-2.5 py-1 text-xs" href={result[v.version].url} download={result[v.version].fileName}>
                Download rebuilt file
              </a>
            ) : (
              <button type="button" className="btn-secondary px-2.5 py-1 text-xs" disabled={busy !== null} onClick={() => rebuild(v.version)}>
                {busy === v.version ? <Spinner className="h-3 w-3" /> : null} Rebuild .pptx
              </button>
            )}
            {result[v.version]?.error && <span className="w-full text-xs text-red-600">{result[v.version].error}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
