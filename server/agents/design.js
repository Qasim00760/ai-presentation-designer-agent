// Design agent. Lays out every slide on the deck's single grid, using the design standard,
// and produces the structured description of every element (position, size, content).
// It never designs a slide from scratch: each slide uses one of a small set of layouts that
// all share the same margins, title position and content area.
import { layoutSlide } from '../design/layout.js';
import { measureTexts, renderMermaid } from '../design/render.js';
import { fitToBox } from '../lib/imaging.js';
import { CANVAS, getTheme } from '../design/standard.js';

/** Chooses the layout for each slide from its type and the visuals the other agents made. */
export function chooseLayouts(slides, diagrams, images) {
  const layouts = {};
  const reasons = [];
  slides.forEach((s) => {
    const diagram = diagrams[s.id];
    const image = images[s.id]?.chosen ? images[s.id] : null;
    let layout;
    if (s.type === 'cover') layout = 'cover';
    else if (s.type === 'section') layout = image?.role === 'full' ? 'image_full' : 'section';
    else if (s.type === 'stats') layout = 'stats';
    else if (s.type === 'comparison') layout = 'comparison';
    else if (s.type === 'quote') layout = 'quote';
    else if (diagram) layout = diagram.layout;
    else if (image?.role === 'full') layout = 'image_full';
    else if (image) layout = s.type === 'closing' ? 'closing' : 'bullets_image';
    else layout = s.type === 'closing' ? 'closing' : 'bullets';
    layouts[s.id] = layout;
  });
  // Rhythm: three plain text slides in a row read as a wall of text. Note it for the refinement agent.
  let run = 0;
  slides.forEach((s) => {
    run = layouts[s.id] === 'bullets' ? run + 1 : 0;
    if (run === 3) reasons.push(`Slides up to ${s.id} are three text slides in a row.`);
  });
  return { layouts, notes: reasons };
}

/** Applies the diagram agent's decisions to the slide text (points kept beside a diagram, caption). */
export function applyDiagramText(slide, diagram) {
  if (!diagram) return slide;
  if (diagram.layout === 'diagram') return { ...slide, bullets: [], subtitle: '', caption: diagram.caption || slide.caption || '' };
  const keep = diagram.keepPoints?.length ? diagram.keepPoints : (slide.bullets || []).slice(0, 3);
  return { ...slide, bullets: keep.slice(0, 3), subtitle: '' };
}

/**
 * Creates the context the layout engine uses to measure text and to place photos and diagrams.
 * files: { get(key) -> Buffer, put(key, buffer, type) -> url }
 */
export function layoutContext({ deckId, themeId, state, files, version }) {
  const theme = getTheme(themeId);
  return {
    theme,
    measure: (items) => measureTexts(theme, items),
    imageFor: (slide) => state.images?.[slide.id]?.chosen || null,
    async placeImage(slide, box, id, { bleed = false } = {}) {
      const info = state.images[slide.id];
      const source = await files.get(info.chosen.key);
      const radius = bleed ? 0 : theme.imageRadius;
      const out = await fitToBox(source, box, { radius, matte: theme.colors.background });
      const key = `${deckId}/v${version}/${slide.id}-photo-${box.w}x${box.h}.${out.format === 'png' ? 'png' : 'jpg'}`;
      await files.put(key, out.buffer, out.format === 'png' ? 'image/png' : 'image/jpeg');
      return { id, type: 'image', role: 'photo', x: box.x, y: box.y, w: box.w, h: box.h, src: key, radius, sharpness: Math.round(out.sharpness * 100) / 100, bleed };
    },
    async placeDiagram(slide, box, id, { align = 'center' } = {}) {
      const d = state.diagrams[slide.id];
      const out = await renderMermaid(theme, d.code, box);
      const key = `${deckId}/v${version}/${slide.id}-diagram-${out.width}x${out.height}.png`;
      await files.put(key, out.png, 'image/png');
      const x = align === 'center' ? Math.round(box.x + (box.w - out.width) / 2) : box.x;
      const y = Math.round(box.y + (box.h - out.height) / 2);
      return { id, type: 'image', role: 'diagram', x, y, w: out.width, h: out.height, src: key, labelScale: Math.round(out.fit * 100) / 100, sharpness: 2 };
    },
  };
}

/** Builds the full structured description of the deck. */
export async function designDeck({ deckId, themeId, slides, layouts, state, files, version }) {
  const ctx = layoutContext({ deckId, themeId, state, files, version });
  const out = [];
  for (const slide of slides) {
    const content = applyDiagramText(slide, state.diagrams?.[slide.id]);
    out.push(await layoutSlide(ctx, content, layouts[slide.id]));
  }
  return {
    version,
    theme: themeId,
    canvas: CANVAS,
    slides: out,
    createdAt: new Date().toISOString(),
  };
}

/** Rebuilds only some slides of an existing description (used by the refinement agent). */
export async function relayoutSlides({ deckId, themeId, spec, slides, layouts, state, files, version, ids }) {
  const ctx = layoutContext({ deckId, themeId, state, files, version });
  const next = [];
  for (const slide of slides) {
    const existing = spec.slides.find((s) => s.id === slide.id);
    if (existing && !ids.includes(slide.id) && existing.layout === layouts[slide.id]) {
      next.push(existing);
      continue;
    }
    const content = applyDiagramText(slide, state.diagrams?.[slide.id]);
    next.push(await layoutSlide(ctx, content, layouts[slide.id]));
  }
  return { ...spec, version, slides: next, createdAt: new Date().toISOString() };
}
