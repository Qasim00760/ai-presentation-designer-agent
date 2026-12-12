import { AlertTriangle, Check, Eye } from 'lucide-react';
import { Spinner } from './ui';

export const AGENTS = [
  { id: 'orchestrator', name: 'Orchestrator', does: 'Plans the deck and reviews every step' },
  { id: 'content', name: 'Content', does: 'Writes the slide by slide draft' },
  { id: 'diagram', name: 'Diagram', does: 'Turns processes and numbers into diagrams' },
  { id: 'image', name: 'Image', does: 'Finds and picks one photo per slide that needs it' },
  { id: 'design', name: 'Design', does: 'Lays out every slide on one grid' },
  { id: 'refinement', name: 'Refinement', does: 'Checks the deck against the standard and fixes it' },
  { id: 'export', name: 'Export', does: 'Builds the editable PowerPoint file' },
];

export function AgentList() {
  return (
    <ol className="space-y-3">
      {AGENTS.map((a, i) => (
        <li key={a.id} className="flex gap-3">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand">{i + 1}</span>
          <span className="text-sm leading-snug">
            <span className="font-medium text-ink">{a.name} agent</span>
            <span className="block text-muted">{a.does}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function StatusIcon({ status }) {
  if (status === 'done') return <Check className="h-3.5 w-3.5" />;
  if (status === 'working') return <Spinner className="h-3.5 w-3.5" />;
  if (status === 'watching') return <Eye className="h-3.5 w-3.5" />;
  if (status === 'error') return <AlertTriangle className="h-3.5 w-3.5" />;
  return null;
}

const STYLE = {
  done: 'bg-emerald-600 text-white',
  working: 'bg-brand text-white',
  watching: 'bg-brand-soft text-brand ring-1 ring-brand/20',
  error: 'bg-amber-500 text-white',
  waiting: 'bg-white text-muted ring-1 ring-line',
};

const LABEL = { done: 'Done', working: 'Working', watching: 'Reviewing', error: 'Paused', waiting: 'Waiting' };

/** The seven agents with where each one stands. */
export function PipelineStepper({ agents }) {
  return (
    <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
      {agents.map((a, i) => (
        <li key={a.id} className={`rounded-lg border px-3 py-2.5 ${a.status === 'working' ? 'border-brand/40 bg-brand-soft/60' : 'border-line bg-white'}`}>
          <div className="flex items-center gap-2">
            <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${STYLE[a.status] || STYLE.waiting}`}>
              <StatusIcon status={a.status} />
              {a.status === 'waiting' ? i + 1 : null}
            </span>
            <span className="truncate text-sm font-medium text-ink">{a.name}</span>
          </div>
          <span className="mt-1 block text-xs text-muted">{LABEL[a.status] || 'Waiting'}</span>
        </li>
      ))}
    </ol>
  );
}
