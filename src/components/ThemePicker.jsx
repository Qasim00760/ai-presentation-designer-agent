import { Check, Wand2 } from 'lucide-react';

const FONT_STACK = {
  Arial: 'Arial, "Helvetica Neue", Helvetica, sans-serif',
  Calibri: 'Calibri, Carlito, "Segoe UI", sans-serif',
  Georgia: 'Georgia, Gelasio, "Times New Roman", serif',
};

/** A small drawing of a slide in the theme: background, accent bar, title, points and a panel. */
export function ThemeThumb({ theme, className = '' }) {
  const c = theme.colors;
  return (
    <div className={`relative aspect-[16/9] overflow-hidden rounded-md ring-1 ring-black/5 ${className}`} style={{ background: c.background }}>
      <div className="absolute left-[7%] top-[13%] h-[3%] w-[8%]" style={{ background: c.accent }} />
      <div
        className="absolute left-[7%] top-[20%] text-[11px] font-bold leading-tight"
        style={{ color: c.text, fontFamily: FONT_STACK[theme.fonts.heading] }}
      >
        Quarterly review
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="absolute left-[7%] flex items-center gap-1" style={{ top: `${46 + i * 12}%` }}>
          <span className="h-1 w-1" style={{ background: c.primary }} />
          <span className="h-[3px] rounded-full" style={{ width: `${34 - i * 6}px`, background: c.text, opacity: 0.55 }} />
        </div>
      ))}
      <div className="absolute bottom-[12%] right-[7%] top-[44%] w-[40%]" style={{ background: c.surface, borderRadius: theme.imageRadius ? 4 : 0 }}>
        <div className="absolute bottom-[18%] left-[16%] h-[40%] w-[14%]" style={{ background: c.primary }} />
        <div className="absolute bottom-[18%] left-[38%] h-[60%] w-[14%]" style={{ background: c.primary }} />
        <div className="absolute bottom-[18%] left-[60%] h-[28%] w-[14%]" style={{ background: c.accent }} />
      </div>
    </div>
  );
}

export default function ThemePicker({ themes, value, onChange }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <button
        type="button"
        onClick={() => onChange('')}
        className={`group relative flex flex-col rounded-lg border p-2 text-left transition ${value === '' ? 'border-brand ring-2 ring-brand/15' : 'border-line hover:border-gray-300'}`}
      >
        <div className="flex aspect-[16/9] items-center justify-center rounded-md bg-gray-50 text-muted ring-1 ring-black/5">
          <Wand2 className="h-5 w-5" />
        </div>
        <span className="mt-2 text-sm font-medium text-ink">Agent picks</span>
        <span className="text-xs text-muted">Chosen from your topic and tone</span>
        {value === '' && <Check className="absolute right-3 top-3 h-4 w-4 text-brand" />}
      </button>
      {themes.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => onChange(t.id)}
          title={t.description}
          className={`relative flex flex-col rounded-lg border p-2 text-left transition ${value === t.id ? 'border-brand ring-2 ring-brand/15' : 'border-line hover:border-gray-300'}`}
        >
          <ThemeThumb theme={t} />
          <span className="mt-2 text-sm font-medium text-ink">{t.name}</span>
          <span className="text-xs text-muted">
            {t.fonts.heading === t.fonts.body ? t.fonts.heading : `${t.fonts.heading} and ${t.fonts.body}`}
          </span>
          {value === t.id && <Check className="absolute right-3 top-3 h-4 w-4 text-brand" />}
        </button>
      ))}
    </div>
  );
}
