import { NavLink, Route, Routes, Link } from 'react-router-dom';
import NewDeck from './pages/NewDeck';
import DeckPage from './pages/DeckPage';
import Library from './pages/Library';

function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2.5">
      <svg viewBox="0 0 32 32" className="h-8 w-8" aria-hidden="true">
        <rect width="32" height="32" rx="7" fill="#1f2a6b" />
        <rect x="7" y="9" width="18" height="12" rx="1.5" fill="none" stroke="#fff" strokeWidth="2" />
        <rect x="10" y="12.5" width="5" height="1.8" fill="#f2b84b" />
        <path d="M16 21v3.5M12.5 24.5h7" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <span className="leading-tight">
        <span className="block text-sm font-semibold text-ink">Presentation Designer</span>
        <span className="block text-xs text-muted">Seven agents, one editable deck</span>
      </span>
    </Link>
  );
}

const nav = ({ isActive }) => `rounded-lg px-3 py-2 text-sm font-medium transition ${isActive ? 'bg-brand-soft text-brand' : 'text-ink-2 hover:bg-gray-100'}`;

export default function App() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-line bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <Logo />
          <nav className="flex items-center gap-1">
            <NavLink to="/" end className={nav}>
              New presentation
            </NavLink>
            <NavLink to="/decks" className={nav}>
              My presentations
            </NavLink>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
        <Routes>
          <Route path="/" element={<NewDeck />} />
          <Route path="/decks" element={<Library />} />
          <Route path="/decks/:id" element={<DeckPage />} />
          <Route path="*" element={<p className="text-sm text-muted">This page does not exist.</p>} />
        </Routes>
      </main>
      <footer className="border-t border-line bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-muted sm:px-6">
          <span>Built by Muhammad Qasim</span>
          <span>
            Photos from{' '}
            <a className="underline hover:text-ink" href="https://www.pexels.com" target="_blank" rel="noreferrer">
              Pexels
            </a>
          </span>
        </div>
      </footer>
    </div>
  );
}
