// Plain-language checks shared by the content, orchestrator and refinement agents.
import { BANNED_WORDS } from '../design/standard.js';

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}\u{FE0F}]/gu;
const PLACEHOLDER = /(lorem ipsum|\bTBD\b|\bTBC\b|\bXX+\b|\[[^\]]{1,40}\]|\{[^}]{1,40}\}|<[^>]{1,40}>|insert (?:text|image|name|here)|your (?:company|name) here)/i;

/** Normalizes text the model wrote: no dashes as punctuation, no emoji, single spaces. */
export function tidy(text) {
  if (text === undefined || text === null) return '';
  return String(text)
    .replace(EMOJI, '')
    .replace(/\s*[—―]\s*/g, ', ') // em dash
    .replace(/(\d)\s*–\s*(\d)/g, '$1 to $2') // en dash in ranges
    .replace(/\s*–\s*/g, ', ') // other en dashes
    .replace(/\s+-{1,2}\s+/g, ', ') // spaced hyphen used as a dash
    .replace(/,\s*,/g, ',')
    .replace(/!+/g, '.')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.:;?])/g, '$1')
    .replace(/^[,;:\s]+/, '')
    .trim();
}

export function bannedWordsIn(text) {
  const lower = ` ${String(text || '').toLowerCase()} `;
  return BANNED_WORDS.filter((w) => new RegExp(`[^a-z]${w.replace(/[-\s]/g, '[-\\s]')}[^a-z]`).test(lower));
}

export function hasDash(text) {
  return /[–—―]|\s-{1,2}\s/.test(String(text || ''));
}

export function hasPlaceholder(text) {
  return PLACEHOLDER.test(String(text || ''));
}

export function hasEmoji(text) {
  return EMOJI.test(String(text || '')) || /[\u{1F300}-\u{1FAFF}]/u.test(String(text || ''));
}

export function wordCount(text) {
  return String(text || '').split(/\s+/).filter(Boolean).length;
}

const STOP = new Set('a an the and or of to in on for with at by from is are was were be this that it its as we our you your they their can will not'.split(' '));
function tokens(text) {
  return new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t && !STOP.has(t)),
  );
}

/** Word overlap between two lines, 0 to 1. Used to find a point that repeats another slide. */
export function similarity(a, b) {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.size || !tb.size) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared += 1;
  return shared / Math.min(ta.size, tb.size);
}

/** Every piece of text on a content slide, with a label saying where it sits. */
export function slideTexts(slide) {
  const out = [];
  if (slide.title) out.push(['title', slide.title]);
  if (slide.subtitle) out.push(['subtitle', slide.subtitle]);
  (slide.bullets || []).forEach((b, i) => out.push([`point ${i + 1}`, b]));
  (slide.stats || []).forEach((s, i) => {
    out.push([`number ${i + 1}`, s.value]);
    out.push([`number ${i + 1} label`, s.label]);
  });
  (slide.columns || []).forEach((c, i) => {
    out.push([`column ${i + 1} heading`, c.heading]);
    (c.bullets || []).forEach((b, j) => out.push([`column ${i + 1} point ${j + 1}`, b]));
  });
  if (slide.quote?.text) out.push(['quote', slide.quote.text]);
  if (slide.quote?.attribution) out.push(['quote source', slide.quote.attribution]);
  if (slide.caption) out.push(['caption', slide.caption]);
  return out;
}

/** Language problems on one slide, as short notes an agent can act on. */
export function languageIssues(slide) {
  const issues = [];
  for (const [where, text] of slideTexts(slide)) {
    const banned = bannedWordsIn(text);
    if (banned.length) issues.push(`${where} uses banned word "${banned[0]}"`);
    if (hasDash(text)) issues.push(`${where} uses dash punctuation`);
    if (hasPlaceholder(text)) issues.push(`${where} contains placeholder text`);
    if (hasEmoji(text)) issues.push(`${where} contains an emoji`);
  }
  return issues;
}
