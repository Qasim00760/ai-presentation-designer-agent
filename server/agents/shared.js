// Shapes and helpers that several agents share.
import { z } from 'zod';
import { tidy } from '../lib/text.js';
import { LIMITS } from '../design/standard.js';

export const SLIDE_TYPES = ['cover', 'section', 'bullets', 'stats', 'comparison', 'quote', 'closing'];

const str = z.preprocess((v) => (v === null || v === undefined ? '' : String(v)), z.string());
const strList = z.preprocess((v) => (Array.isArray(v) ? v : v ? [v] : []), z.array(str));

export const slideSchema = z.object({
  id: str.optional(),
  type: str.optional(),
  purpose: str.optional(),
  title: str.optional(),
  subtitle: str.optional(),
  byline: str.optional(),
  bullets: strList.optional(),
  stats: z.preprocess((v) => (Array.isArray(v) ? v : []), z.array(z.object({ value: str, label: str }).passthrough())).optional(),
  columns: z
    .preprocess((v) => (Array.isArray(v) ? v : []), z.array(z.object({ heading: str, bullets: strList.optional() }).passthrough()))
    .optional(),
  quote: z.preprocess((v) => (v && typeof v === 'object' ? v : undefined), z.object({ text: str, attribution: str.optional() }).optional()),
  caption: str.optional(),
  visual: z.preprocess((v) => (v && typeof v === 'object' ? v : undefined), z.object({ kind: str.optional(), hint: str.optional() }).passthrough().optional()),
});

/** Cleans one slide from a model: known type, tidy text, limits applied, nothing undefined. */
const NUMBER_RE = /((?:about|around|over|under|nearly|up to)\s+)?((?:rs\.?|pkr|usd|\$|€|£)\s?)?\d[\d.,]*\s?(?:%|x|k|m|bn|million|billion|thousand|lakh|crore|kw|mw|kwh|years?|months?|weeks?|days?|hours?|minutes?|schools?|people|students?)?(?![a-z])/i;
const JOINERS = new Set(['through', 'including', 'from', 'per', 'in', 'for', 'with', 'by', 'of', 'at', 'to', 'over', 'after']);

/**
 * A key number should read at a glance. When a value carries a whole phrase
 * ("Rs 1.4 million per kit including batteries"), keep the number and its unit as the value
 * and move the rest of the words that the label does not already say into the label.
 */
export function shortenStat(stat) {
  if (!stat.value || stat.value.length <= LIMITS.statValueChars) return stat;
  const m = stat.value.match(NUMBER_RE);
  if (!m) return stat;
  let value = m[0].trim().replace(/\s+million$/i, 'M').replace(/\s+billion$/i, 'B').replace(/\s+thousand$/i, 'K');
  value = value.charAt(0).toUpperCase() + value.slice(1);
  if (value.length > LIMITS.statValueChars) return stat;
  const known = new Set(stat.label.toLowerCase().split(/\s+/));
  const rest = `${stat.value.slice(0, m.index)} ${stat.value.slice(m.index + m[0].length)}`
    .split(/\s+/)
    .filter((w) => w && !known.has(w.toLowerCase()));
  while (rest.length && JOINERS.has(rest[rest.length - 1].toLowerCase())) rest.pop();
  // Drop a leading word that only qualifies the number, now that the number has moved.
  while (rest.length && /^(about|around|over|under|nearly)$/i.test(rest[0])) rest.shift();
  // A second number means the value holds a comparison; leave it for the content agent to rewrite.
  if (rest.some((w) => /\d/.test(w))) return stat;
  if (!rest.length) return { value, label: stat.label };
  const extra = rest.join(' ');
  const glue = JOINERS.has(rest[0].toLowerCase()) ? ' ' : ', ';
  return { value, label: `${stat.label}${glue}${extra.charAt(0).toLowerCase()}${extra.slice(1)}` };
}

export function normalizeSlide(raw, index) {
  const parsed = slideSchema.safeParse(raw || {});
  const s = parsed.success ? parsed.data : {};
  const type = SLIDE_TYPES.includes(s.type) ? s.type : 'bullets';
  const slide = {
    id: s.id && /^s\d+[a-z]?$/.test(s.id) ? s.id : `s${index + 1}`,
    type,
    purpose: tidy(s.purpose),
    title: tidy(s.title),
    subtitle: tidy(s.subtitle),
    byline: tidy(s.byline),
    bullets: (s.bullets || []).map(tidy).filter(Boolean),
    stats: (s.stats || []).map((x) => shortenStat({ value: tidy(x.value), label: tidy(x.label) })).filter((x) => x.value && x.label).slice(0, LIMITS.statsPerSlide),
    columns: (s.columns || [])
      .map((c) => ({ heading: tidy(c.heading), bullets: (c.bullets || []).map(tidy).filter(Boolean) }))
      .filter((c) => c.heading)
      .slice(0, 2),
    quote: s.quote?.text ? { text: tidy(s.quote.text).replace(/^["“]|["”]$/g, ''), attribution: tidy(s.quote.attribution) } : null,
    caption: tidy(s.caption),
    visual: { kind: ['image', 'diagram'].includes(s.visual?.kind) ? s.visual.kind : 'none', hint: tidy(s.visual?.hint) },
  };
  if (slide.type === 'stats' && slide.stats.length < 2) slide.type = 'bullets';
  if (slide.type === 'comparison' && slide.columns.length < 2) slide.type = 'bullets';
  if (slide.type === 'quote' && !slide.quote) slide.type = 'bullets';
  return slide;
}

/** Gives slides unique ids in order: s1, s2, ... */
export function renumber(slides) {
  return slides.map((s, i) => ({ ...s, id: `s${i + 1}` }));
}

/** A compact text view of the deck, for prompts. */
export function deckAsText(slides) {
  return slides
    .map((s) => {
      const parts = [`[${s.id}] ${s.type.toUpperCase()}: ${s.title}`];
      if (s.subtitle) parts.push(`  subtitle: ${s.subtitle}`);
      if (s.byline) parts.push(`  byline: ${s.byline}`);
      (s.bullets || []).forEach((b) => parts.push(`  - ${b}`));
      (s.stats || []).forEach((x) => parts.push(`  * ${x.value}: ${x.label}`));
      (s.columns || []).forEach((c) => parts.push(`  | ${c.heading}: ${(c.bullets || []).join('; ')}`));
      if (s.quote) parts.push(`  quote: "${s.quote.text}" (${s.quote.attribution || 'no source'})`);
      if (s.caption) parts.push(`  caption: ${s.caption}`);
      return parts.join('\n');
    })
    .join('\n');
}

/** Trims user material so prompts stay within model limits. */
export function clip(text, max = 24000) {
  const s = String(text || '');
  return s.length > max ? `${s.slice(0, max)}\n[material shortened]` : s;
}
