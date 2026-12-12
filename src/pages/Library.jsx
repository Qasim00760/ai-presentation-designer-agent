import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Presentation } from 'lucide-react';
import { api, clientId } from '../lib/api';
import { STATUS, timeAgo } from '../lib/format';
import { Badge, Empty, ErrorNote, Spinner } from '../components/ui';

export default function Library() {
  const [decks, setDecks] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api
      .get(`/api/decks?clientId=${clientId()}`)
      .then((r) => setDecks(r.decks))
      .catch(setError);
  }, []);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight">My presentations</h1>
          <p className="mt-1 text-sm text-muted">Presentations made in this browser.</p>
        </div>
        <Link to="/" className="btn-primary">
          <Plus className="h-4 w-4" /> New presentation
        </Link>
      </div>
      <ErrorNote error={error} />
      {!decks && !error && <Spinner className="h-5 w-5" />}
      {decks && !decks.length && (
        <div className="card">
          <Empty icon={Presentation} title="No presentations yet" text="Describe a talk and the agents will build an editable PowerPoint for you." action={<Link to="/" className="btn-primary">New presentation</Link>} />
        </div>
      )}
      {decks && decks.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {decks.map((d) => {
            const st = STATUS[d.status] || STATUS.running;
            return (
              <Link key={d.id} to={`/decks/${d.id}`} className="card group overflow-hidden transition hover:shadow-md">
                {d.summary?.cover ? <img src={d.summary.cover} alt="" className="aspect-[16/9] w-full object-cover" /> : <div className="aspect-[16/9] w-full bg-gray-100" />}
                <div className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium leading-snug text-ink group-hover:text-brand">{d.title || 'New presentation'}</p>
                    <Badge tone={st.tone}>{st.label}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {d.summary?.slides ? `${d.summary.slides} slides, ` : ''}
                    {timeAgo(d.created_at)}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
