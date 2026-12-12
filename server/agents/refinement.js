// Refinement agent. Checks the whole rendered deck against the design standard, slide by slide,
// and fixes what falls short: it shortens text, removes repeated points, splits slides that carry
// two ideas, adds a missing supporting point, darkens a photo behind text, or changes a layout.
// It keeps going, pass after pass, until it judges that every slide meets the standard.
import { askJson, askVision, visionReady } from '../lib/llm.js';
import { languageIssues, similarity, tidy } from '../lib/text.js';
import { contrastOverImage } from '../lib/imaging.js';
import { contrast } from '../design/layout.js';
import { CANVAS, CONTENT_BOTTOM, DIAGRAM_FONT_PX, GRID, LIMITS, MIN_DIAGRAM_LABEL_PX, SIZES, WRITING_RULES, ZONES, colX, getTheme, standardAsText } from '../design/standard.js';
import { BULLET_INDENT } from '../design/render.js';
import { deckAsText, normalizeSlide } from './shared.js';

const rgb = (hex) => {
  const v = hex.replace('#', '');
  return `rgb(${parseInt(v.slice(0, 2), 16)}, ${parseInt(v.slice(2, 4), 16)}, ${parseInt(v.slice(4, 6), 16)})`;
};

const GRID_X = new Set([0, ...Array.from({ length: 12 }, (_, i) => colX(i)), ...Array.from({ length: 12 }, (_, i) => colX(i) + 32)]);

/**
 * Runs every rule check on the deck.
 * renders: output of renderDeck (what the browser actually drew), one per slide.
 * photos: key -> Buffer for photos that have text on top.
 */
export async function checkDeck({ spec, slides, renders, themeId, photos = {} }) {
  const theme = getTheme(themeId);
  const issues = [];
  const add = (slide, code, message, kind = 'text', severity = 'fix') => issues.push({ slide, code, message, kind, severity });
  const palette = new Set(Object.values(theme.colors).map(rgb));
  palette.add('rgba(0, 0, 0, 0)');
  const families = new Set();
  const sizes = new Set();
  const titlePositions = new Set();

  for (let i = 0; i < spec.slides.length; i += 1) {
    const s = spec.slides[i];
    const content = slides.find((x) => x.id === s.id) || {};
    const drawn = renders?.[i]?.drawn || [];
    const byId = new Map(drawn.map((d) => [d.id, d]));

    // Text fits its box and stays inside the content area.
    if (s.metrics.overflow) add(s.id, 'overflow', `Content runs ${s.metrics.contentBottom - CONTENT_BOTTOM}px below the content area.`);
    for (const el of s.elements.filter((e) => e.type === 'text')) {
      const d = byId.get(el.id);
      if (d && d.scrollH > d.h + 2) add(s.id, 'overflow', `Text "${el.text.slice(0, 40)}" does not fit its box.`);
      if (d) {
        families.add(d.fontFamily.split(',')[0].replace(/["']/g, '').trim());
        sizes.add(d.fontSize);
        if (!palette.has(d.color)) add(s.id, 'color', `Text uses a color outside the deck's color set (${d.color}).`, 'auto');
      }
      if (!GRID_X.has(el.x) && !GRID_X.has(el.x - BULLET_INDENT)) add(s.id, 'grid', `"${el.text.slice(0, 30)}" starts off the grid at x=${el.x}.`, 'layout');
      const insideMargins = el.x >= GRID.marginX - 1 && el.x + el.w <= CANVAS.width - GRID.marginX + 1 && el.y >= GRID.marginTop - 1 && el.y + el.h <= CANVAS.height - GRID.marginBottom + 1;
      if (!insideMargins) add(s.id, 'margin', `"${el.text.slice(0, 30)}" breaks into the slide margin.`, 'text');
    }
    for (const el of s.elements.filter((e) => e.type === 'shape')) {
      const d = byId.get(el.id);
      if (d && !palette.has(d.background)) add(s.id, 'color', `A shape uses a color outside the deck's color set (${d.background}).`, 'auto');
    }

    // Text limits.
    if (s.metrics.bodyLines > LIMITS.bodyLinesPerSlide) {
      // Tell the fixer how much room a line has in this layout, so it can cut to fit in one go.
      const body = s.elements.find((e) => e.role === 'body' && e.bullet);
      const perLine = body ? Math.floor((body.w - BULLET_INDENT) / (SIZES.body * (4 / 3) * 0.5)) : 60;
      add(s.id, 'too_many_lines', `${s.metrics.bodyLines} lines of body text; the limit is ${LIMITS.bodyLinesPerSlide}. In this layout a line holds about ${perLine} characters, so keep each point under ${perLine} characters or use fewer points.`);
    }
    if (s.metrics.titleLines > LIMITS.titleLines) add(s.id, 'title_long', `Title wraps to ${s.metrics.titleLines} lines; keep it to ${LIMITS.titleLines}.`);
    if (['bullets', 'bullets_image', 'closing'].includes(s.layout) && !(content.bullets || []).length && !content.subtitle) {
      add(s.id, 'thin', 'Slide has a title and nothing to support it. Add one short supporting point or merge it.');
    }

    // Same title position on every content slide.
    const title = s.elements.find((e) => e.role === 'title');
    if (title && !['cover', 'section', 'image_full', 'quote'].includes(s.layout) && s.background !== 'primary') {
      titlePositions.add(`${title.x},${title.y}`);
      if (title.x !== ZONES.title.x || title.y !== ZONES.title.y) add(s.id, 'grid', 'Title is not in the deck title position.', 'layout');
    }

    // Images: sharp, not stretched, readable diagrams, text on photos stays readable.
    for (const el of s.elements.filter((e) => e.type === 'image')) {
      if (el.role === 'photo' && el.sharpness < LIMITS.minImageSharpness) add(s.id, 'blurry', `Photo has ${el.sharpness}x pixels for its size and would look soft.`, 'image');
      if (el.role === 'diagram' && DIAGRAM_FONT_PX * el.labelScale < MIN_DIAGRAM_LABEL_PX) add(s.id, 'diagram_small', `Diagram labels would be ${Math.round(DIAGRAM_FONT_PX * el.labelScale)}px, too small to read.`, 'layout');
    }
    if (s.layout === 'image_full') {
      const photo = s.elements.find((e) => e.role === 'photo');
      const scrim = s.elements.find((e) => e.role === 'scrim');
      const buf = photo && photos[photo.src];
      if (buf) {
        for (const el of s.elements.filter((e) => e.type === 'text')) {
          const ratio = await contrastOverImage(buf, { w: photo.w, h: photo.h }, el, theme.colors[el.color], scrim ? { color: theme.colors[scrim.fill], opacity: scrim.opacity } : null);
          const need = el.size === 'title' ? LIMITS.minContrastLarge + 1 : LIMITS.minContrast;
          if (ratio < need) add(s.id, 'contrast', `Text over the photo has contrast ${ratio.toFixed(1)}:1; it needs ${need}:1.`, 'auto');
        }
      }
    } else {
      const bg = theme.colors[s.background] || theme.colors.background;
      for (const el of s.elements.filter((e) => e.type === 'text')) {
        const ratio = contrast(theme.colors[el.color] || theme.colors.text, el.inPanel ? theme.colors.surface : bg);
        if (ratio < LIMITS.minContrast) add(s.id, 'contrast', `Text contrast is ${ratio.toFixed(1)}:1.`, 'auto');
      }
    }

    for (const note of languageIssues(content)) add(s.id, 'language', note);
  }

  // Points that repeat another slide.
  const seen = [];
  for (const s of slides) {
    for (const b of s.bullets || []) {
      const dup = seen.find((x) => x.slide !== s.id && similarity(x.text, b) >= 0.75);
      if (dup) add(s.id, 'repeat', `Point "${b.slice(0, 50)}" repeats slide ${dup.slide}.`, 'auto');
      seen.push({ slide: s.id, text: b });
    }
  }

  // Deck wide rules.
  if (families.size > 2) add(null, 'fonts', `${families.size} font families are used; the limit is 2.`, 'auto');
  if (sizes.size > 3) add(null, 'sizes', `${sizes.size} font sizes are used; the limit is 3.`, 'auto');
  if (titlePositions.size > 1) add(null, 'grid', 'Titles sit in different places across slides.', 'layout');
  return { issues, fonts: [...families], sizes: [...sizes] };
}

/** Fixes that need no judgment. Returns the changed slides and what was done. */
export function autoFix({ slides, spec, issues, state }) {
  const changes = [];
  const touched = new Set();
  let next = slides.map((s) => ({ ...s, bullets: [...(s.bullets || [])] }));

  // Remove a point that repeats an earlier slide.
  for (const issue of issues.filter((i) => i.code === 'repeat')) {
    const slide = next.find((s) => s.id === issue.slide);
    const m = issue.message.match(/Point "(.+?)" repeats/);
    if (!slide || !m) continue;
    const idx = slide.bullets.findIndex((b) => b.startsWith(m[1]));
    if (idx >= 0 && slide.bullets.length > 1) {
      slide.bullets.splice(idx, 1);
      touched.add(slide.id);
      changes.push(`${slide.id}: removed a point that repeated ${issue.message.split('repeats slide ')[1]}`);
    }
  }

  // Darken the layer behind text on a photo until it reads.
  for (const issue of issues.filter((i) => i.code === 'contrast')) {
    const slide = next.find((s) => s.id === issue.slide);
    const specSlide = spec.slides.find((s) => s.id === issue.slide);
    if (!slide || specSlide?.layout !== 'image_full') continue;
    const current = slide.scrimOpacity ?? 0.55;
    if (current < 0.8 && !touched.has(`scrim-${slide.id}`)) {
      slide.scrimOpacity = Math.round((current + 0.1) * 100) / 100;
      touched.add(slide.id);
      touched.add(`scrim-${slide.id}`);
      changes.push(`${slide.id}: darkened the layer behind the title to ${Math.round(slide.scrimOpacity * 100)}% for contrast`);
    }
  }

  // A diagram too busy for the space beside text gets the full width instead.
  for (const issue of issues.filter((i) => i.code === 'diagram_small')) {
    const d = state.diagrams?.[issue.slide];
    if (d && d.layout === 'diagram_text') {
      d.layout = 'diagram';
      d.caption = d.caption || '';
      touched.add(issue.slide);
      changes.push(`${issue.slide}: gave the diagram the full width so its labels stay readable`);
    }
  }

  // A soft photo is worse than no photo.
  for (const issue of issues.filter((i) => i.code === 'blurry')) {
    if (state.images?.[issue.slide]?.chosen) {
      state.images[issue.slide].dropped = state.images[issue.slide].chosen;
      state.images[issue.slide].chosen = null;
      touched.add(issue.slide);
      changes.push(`${issue.slide}: removed a photo that would look soft at this size`);
    }
  }

  // Text the model wrote with dashes or emoji is tidied in place.
  next = next.map((s) => {
    const tidied = normalizeSlide({ ...s }, 0);
    tidied.id = s.id;
    tidied.scrimOpacity = s.scrimOpacity;
    return tidied;
  });
  return { slides: next, changes, touched: [...touched].filter((t) => !t.startsWith('scrim-')) };
}

const FIX_SYSTEM = `You are the refinement agent: the last step between a good deck and a professional one.
You get slides that failed checks against the design standard, with the exact problems found.
Fix every problem directly. You may:
- shorten a title or a point (keep the meaning, cut words),
- remove a point that repeats another slide or adds nothing,
- merge two short points into one,
- split a slide that carries two ideas into two slides ("split": the second slide),
- add one short supporting point to a slide that is too thin, using only facts from the deck or the plan,
- rewrite any line that uses a banned word or dash punctuation.
Never invent facts, numbers, names or quotes. Keep the slide type unless it must change.

${standardAsText()}

${WRITING_RULES}

Return JSON: {"changes": ["one line per fix, naming the slide"], "slides": [{"id": "s3", "type": "...", "title": "...", "subtitle": "...", "bullets": [], "stats": [], "columns": [], "quote": null, "caption": "", "split": null or {second slide}}]}`;

/** Asks the model to fix text problems on the slides that have them. */
export async function textFix({ slides, issues, brief }) {
  const ids = [...new Set(issues.filter((i) => i.kind === 'text' && i.slide).map((i) => i.slide))];
  if (!ids.length) return { slides, changes: [], touched: [] };
  const targets = slides.filter((s) => ids.includes(s.id));
  const user = `PLAN: ${brief.purpose} Audience: ${brief.audience}.\n\nWHOLE DECK FOR CONTEXT:\n${deckAsText(slides)}\n\nSLIDES TO FIX:\n${JSON.stringify(targets)}\n\nPROBLEMS:\n${issues
    .filter((i) => ids.includes(i.slide) && i.kind === 'text')
    .map((i) => `- ${i.slide}: ${i.message}`)
    .join('\n')}`;
  const { data } = await askJson({ role: 'refinement', system: FIX_SYSTEM, user, temperature: 0.2 });
  const fixed = new Map();
  const splits = new Map();
  for (const raw of data.slides || []) {
    if (!ids.includes(raw.id)) continue;
    const original = slides.find((s) => s.id === raw.id);
    const merged = normalizeSlide({ ...original, ...raw, type: raw.type || original.type, visual: original.visual }, 0);
    merged.id = raw.id;
    merged.scrimOpacity = original.scrimOpacity;
    fixed.set(raw.id, merged);
    if (raw.split && raw.split.title) {
      const second = normalizeSlide({ ...raw.split, type: raw.split.type || 'bullets' }, 0);
      second.id = nextId(slides, raw.id);
      splits.set(raw.id, second);
    }
  }
  const out = [];
  const touched = [];
  for (const s of slides) {
    if (fixed.has(s.id)) {
      out.push(fixed.get(s.id));
      touched.push(s.id);
      if (splits.has(s.id)) {
        out.push(splits.get(s.id));
        touched.push(splits.get(s.id).id);
      }
    } else out.push(s);
  }
  return { slides: out, changes: (data.changes || []).map(tidy).filter(Boolean), touched };
}

function nextId(slides, id) {
  const base = id.replace(/[a-z]$/, '');
  for (const letter of 'bcdefgh') {
    if (!slides.some((s) => s.id === `${base}${letter}`)) return `${base}${letter}`;
  }
  return `${base}z`;
}

/**
 * Last resort when the pass limit is reached: trim points until the slide fits, so the
 * final file never has text spilling out of its box.
 */
export function forceFit(slides, issues) {
  const changes = [];
  const ids = new Set(issues.filter((i) => ['overflow', 'too_many_lines'].includes(i.code)).map((i) => i.slide));
  const next = slides.map((s) => {
    if (!ids.has(s.id)) return s;
    const copy = { ...s, bullets: [...(s.bullets || [])], columns: (s.columns || []).map((c) => ({ ...c, bullets: [...(c.bullets || [])] })) };
    if (copy.bullets.length > 2) {
      copy.bullets.pop();
      changes.push(`${s.id}: removed the last point so the slide fits`);
    } else if (copy.subtitle) {
      copy.subtitle = '';
      changes.push(`${s.id}: removed the lead line so the slide fits`);
    } else if (copy.columns.some((c) => c.bullets.length > 1)) {
      copy.columns.forEach((c) => c.bullets.splice(1));
      changes.push(`${s.id}: kept one point per column so the slide fits`);
    }
    return copy;
  });
  return { slides: next, changes, touched: [...ids] };
}

const VISUAL_SYSTEM = `You are the refinement agent looking at rendered slide previews, in order.
Check each slide against the design standard and say what a careful designer would still fix:
crowding, text hard to read, a photo that does not fit the slide or the rest of the deck, a slide with two ideas,
an awkward line break, something that looks misaligned compared with the other slides.
Only report real problems you can see. Do not report taste.

${standardAsText()}

Return JSON: {"issues": [{"slide": "s3", "problem": "...", "fix": "text | photo | layout"}]}`;

/** Looks at the slide previews with a vision model, when one is set up. */
export async function visualReview({ spec, previews }) {
  if (!visionReady() || !previews?.length) return { issues: [], used: false };
  const res = await askVision({
    role: 'refinement',
    system: VISUAL_SYSTEM,
    user: `Slides in order: ${spec.slides.map((s) => `${s.id} (${s.layout})`).join(', ')}.`,
    images: previews.map((p) => ({ buffer: p, mime: 'image/jpeg' })),
  });
  if (!res?.data?.issues) return { issues: [], used: Boolean(res) };
  const ids = new Set(spec.slides.map((s) => s.id));
  return {
    used: true,
    issues: res.data.issues
      .filter((i) => ids.has(i.slide) && i.problem)
      .slice(0, 8)
      .map((i) => ({ slide: i.slide, code: 'visual', message: tidy(i.problem), kind: i.fix === 'text' ? 'text' : 'advice', severity: 'advice' })),
  };
}

const FINAL_SYSTEM = `You are the refinement agent making the final call before export.
All automatic checks pass: text fits, fonts, sizes, colors and grid are right. Now read the deck as a whole and reason slide by slide:
does each slide carry one clear idea, in plain words, without repeating another slide, and does the deck tell the planned story?
Approve when every slide meets the standard. If a slide still falls short, name it and say exactly what to change.

${WRITING_RULES}

Return JSON: {"approved": true or false, "reasoning": "two or three sentences", "fixes": [{"slide": "s4", "problem": "...", "instruction": "..."}]}`;

export async function finalReview({ slides, spec, brief }) {
  const layoutNote = spec.slides.map((s) => `${s.id}: ${s.layout}, ${s.metrics.bodyLines} body lines`).join('\n');
  const { data } = await askJson({
    role: 'refinement',
    system: FINAL_SYSTEM,
    user: `PLAN:\n${JSON.stringify({ purpose: brief.purpose, audience: brief.audience, key_messages: brief.key_messages })}\n\nDECK:\n${deckAsText(slides)}\n\nLAYOUTS:\n${layoutNote}`,
    temperature: 0.2,
  });
  const ids = new Set(slides.map((s) => s.id));
  const fixes = (data.fixes || [])
    .filter((f) => ids.has(f.slide))
    .map((f) => ({ slide: f.slide, code: 'review', message: tidy(`${f.problem} ${f.instruction}`), kind: 'text', severity: 'fix' }));
  return { approved: Boolean(data.approved) && !fixes.length, reasoning: tidy(data.reasoning), fixes };
}

export { SIZES };
