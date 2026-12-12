import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Download, RotateCcw } from 'lucide-react';
import { api } from '../lib/api';
import { STATUS, fileSize, timeAgo } from '../lib/format';
import { Badge, ErrorNote, Spinner, Tabs } from '../components/ui';
import { PipelineStepper } from '../components/AgentPipeline';
import { ActivityLog, ContentTab, PlanTab, QualityTab, SlideGrid, SlideViewer, VersionsTab, VisualsTab } from '../components/DeckParts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default function DeckPage() {
  const { id } = useParams();
  const [deck, setDeck] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('slides');
  const [viewer, setViewer] = useState(null);
  const running = useRef(false);
  const logBox = useRef(null);

  // The browser asks the orchestrator to take the next step until the deck is finished.
  // Each step is a separate request, so no single request runs for too long.
  const drive = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      for (;;) {
        const next = await api.post(`/api/decks/${id}/advance`);
        setDeck(next);
        // A paused step with a wait time (a free model limit, a short outage) runs again by itself.
        if (next.status === 'error' && next.autoRetry) {
          await sleep(next.autoRetry * 1000);
          continue;
        }
        if (!['queued', 'running'].includes(next.status)) break;
        if (next.busy) await sleep(4000);
      }
    } catch (err) {
      setError(err);
    } finally {
      running.current = false;
    }
  }, [id]);

  useEffect(() => {
    let alive = true;
    api
      .get(`/api/decks/${id}`)
      .then((d) => {
        if (!alive) return;
        setDeck(d);
        if (['queued', 'running'].includes(d.status) || (d.status === 'error' && d.autoRetry)) drive();
      })
      .catch((err) => alive && setError(err));
    return () => {
      alive = false;
    };
  }, [id, drive]);

  // Keep the newest agent activity in view without moving the page itself.
  useEffect(() => {
    if (logBox.current) logBox.current.scrollTop = logBox.current.scrollHeight;
  }, [deck?.log?.length]);

  async function retry() {
    setError(null);
    try {
      setDeck(await api.post(`/api/decks/${id}/retry`));
      drive();
    } catch (err) {
      setError(err);
    }
  }

  if (error && !deck) return <ErrorNote error={error} />;
  if (!deck) return <Spinner className="h-5 w-5" />;

  const status = STATUS[deck.status] || STATUS.running;
  const working = ['queued', 'running'].includes(deck.status);
  const done = deck.status === 'done';
  const exp = deck.export;

  const tabs = [
    { id: 'slides', label: 'Slides', count: deck.previews?.urls?.length },
    { id: 'plan', label: 'Plan' },
    { id: 'content', label: 'Content and reviews', count: deck.reviews?.length },
    { id: 'visuals', label: 'Diagrams and photos' },
    { id: 'quality', label: 'Quality report' },
    { id: 'versions', label: 'Versions' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <Link to="/decks" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> My presentations
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-[22px] font-semibold tracking-tight text-ink">{deck.title}</h1>
              <Badge tone={status.tone}>{status.label}</Badge>
            </div>
            <p className="mt-1 max-w-3xl text-sm text-muted">{deck.prompt}</p>
            <p className="mt-1 text-xs text-muted">
              Started {timeAgo(deck.createdAt)}
              {deck.theme ? `, ${deck.theme.name} theme` : ''}
              {deck.materialLength ? `, ${deck.materialLength.toLocaleString()} characters of material` : ''}
            </p>
          </div>
          {done && exp && (
            <div className="flex items-center gap-2">
              <a className="btn-primary" href={exp.url} download={exp.fileName}>
                <Download className="h-4 w-4" /> Download .pptx
              </a>
            </div>
          )}
        </div>
      </div>

      <div className="card p-4 sm:p-5">
        <PipelineStepper agents={deck.agents} />
        {working && (
          <div className="mt-4 flex items-center gap-2 text-sm text-ink-2">
            <Spinner className="h-4 w-4 text-brand" />
            <span>{deck.activity || 'Working'}</span>
          </div>
        )}
        {deck.status === 'error' && deck.autoRetry > 0 && (
          <div className="mt-4 flex items-center gap-2 text-sm text-amber-800">
            <Spinner className="h-4 w-4" />
            <span>{deck.activity || 'Paused for a moment'}. The agents continue by themselves in {deck.autoRetry} seconds.</span>
          </div>
        )}
        {(deck.status === 'failed' || (deck.status === 'error' && !deck.autoRetry)) && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
            <span>
              {deck.status === 'failed' ? 'This step failed three times, so the agents stopped. ' : 'A step did not finish. '}
              {deck.error}
            </span>
            <button type="button" className="btn-secondary py-1.5" onClick={retry}>
              <RotateCcw className="h-4 w-4" /> Try again
            </button>
          </div>
        )}
        {done && exp && (
          <p className="mt-4 text-sm text-ink-2">
            {exp.fileName}, {deck.previews?.urls?.length} slides, {fileSize(exp.size)}. Every text box, photo and diagram is a separate element you can edit in PowerPoint, Keynote or Google Slides.
          </p>
        )}
        <ErrorNote error={error} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="card min-w-0">
          <div className="px-4 sm:px-5">
            <Tabs tabs={tabs} value={tab} onChange={setTab} />
          </div>
          <div className="p-4 sm:p-5">
            {tab === 'slides' && (
              <>
                {deck.previews && !done && <p className="mb-3 text-xs text-muted">Showing version {deck.previews.version} while the agents work.</p>}
                <SlideGrid deck={deck} onOpen={setViewer} />
              </>
            )}
            {tab === 'plan' && <PlanTab deck={deck} />}
            {tab === 'content' && <ContentTab deck={deck} />}
            {tab === 'visuals' && <VisualsTab deck={deck} />}
            {tab === 'quality' && <QualityTab deck={deck} />}
            {tab === 'versions' && <VersionsTab deck={deck} />}
          </div>
        </div>
        <aside className="card self-start lg:sticky lg:top-20">
          <div className="border-b border-line px-5 py-3.5">
            <h2 className="text-sm font-semibold">Agent activity</h2>
          </div>
          <div ref={logBox} className="max-h-[70vh] overflow-y-auto p-5">
            <ActivityLog log={deck.log} />
          </div>
        </aside>
      </div>

      {deck.previews?.urls && <SlideViewer urls={deck.previews.urls} index={viewer} onClose={() => setViewer(null)} onChange={setViewer} />}
    </div>
  );
}
