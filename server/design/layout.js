// The layout engine. It places every element of a slide on the deck's fixed grid and
// returns the structured description: one entry per text box, image, diagram and shape,
// with its exact position, size and content. HTML previews and the .pptx file are both
// built from this description, which keeps them in sync.
import { CANVAS, CONTENT_BOTTOM, GRID, LINE_HEIGHT, PARAGRAPH_GAP, SIZES, ZONES, colX, spanW } from './standard.js';

const lineHeightPx = (size) => SIZES[size] * (4 / 3) * LINE_HEIGHT[size];

function text(id, role, value, opts) {
  return {
    id,
    type: 'text',
    role,
    text: value,
    font: opts.font || 'body',
    size: opts.size || 'body',
    color: opts.color || 'text',
    bold: Boolean(opts.bold),
    align: opts.align || 'left',
    valign: opts.valign || 'top',
    bullet: Boolean(opts.bullet),
    markerColor: opts.markerColor,
    ...(opts.inPanel ? { inPanel: true } : {}),
    x: opts.x,
    y: opts.y,
    w: opts.w,
    h: opts.h,
  };
}

/**
 * Measures a list of text blocks at a given width and stacks them from top to bottom.
 * Returns the placed elements and the y where the stack ends.
 */
async function stack(ctx, blocks, { x, y, w, gap = PARAGRAPH_GAP }) {
  const measured = await ctx.measure(blocks.map((b) => ({ ...b, width: w })));
  const out = [];
  let cursor = y;
  blocks.forEach((b, i) => {
    const m = measured[i];
    const h = Math.max(m.height, Math.ceil(lineHeightPx(b.size || 'body')));
    out.push({ ...text(b.id, b.role, b.text, { ...b, x, y: cursor, w, h }), lines: m.lines });
    cursor += h + (b.gapAfter ?? gap);
  });
  return { elements: out, bottom: cursor - (blocks.length ? blocks[blocks.length - 1].gapAfter ?? gap : 0) };
}

function accentBar(id, y = ZONES.accentBar.y, color = 'accent', x = ZONES.accentBar.x) {
  return { id, type: 'shape', role: 'accent_bar', x, y, w: ZONES.accentBar.w, h: ZONES.accentBar.h, fill: color };
}

async function titleBlock(ctx, slide, { w = ZONES.title.w } = {}) {
  const res = await stack(ctx, [{ id: `${slide.id}-title`, role: 'title', text: slide.title, font: 'heading', size: 'title', bold: true }], {
    x: ZONES.title.x,
    y: ZONES.title.y,
    w,
  });
  return [accentBar(`${slide.id}-bar`), ...res.elements];
}

function bulletBlocks(slide, list, prefix = 'point', markerColor = 'primary') {
  return list.map((b, i) => ({ id: `${slide.id}-${prefix}${i + 1}`, role: 'body', text: b, font: 'body', size: 'body', bullet: true, markerColor }));
}

/** Vertically centers a stack of text blocks inside a band. */
async function centeredStack(ctx, blocks, { x, w, top, bottom, bar = true, barColor = 'accent', idPrefix }) {
  const probe = await stack(ctx, blocks, { x, y: 0, w });
  const barSpace = bar ? ZONES.accentBar.h + 22 : 0;
  const total = probe.bottom + barSpace;
  const start = Math.round(top + (bottom - top - total) / 2);
  const res = await stack(ctx, blocks, { x, y: start + barSpace, w });
  const els = [];
  if (bar) els.push(accentBar(`${idPrefix}-bar`, start, barColor, x));
  return { elements: [...els, ...res.elements], bottom: res.bottom };
}

/** The accent color when it stands out on the primary color, otherwise the background color. */
function markOnPrimary(theme) {
  return contrast(theme.colors.accent, theme.colors.primary) >= 2.2 ? 'accent' : 'background';
}

// ---------- Layouts ----------

async function cover(ctx, slide) {
  const hasImage = Boolean(ctx.imageFor(slide));
  const textW = hasImage ? spanW(6) : spanW(9);
  const blocks = [{ id: `${slide.id}-title`, role: 'title', text: slide.title, font: 'heading', size: 'title', bold: true, gapAfter: 20 }];
  if (slide.subtitle) blocks.push({ id: `${slide.id}-subtitle`, role: 'subtitle', text: slide.subtitle, font: 'body', size: 'subheading', gapAfter: 28 });
  if (slide.byline) blocks.push({ id: `${slide.id}-byline`, role: 'body', text: slide.byline, font: 'body', size: 'body', color: 'primary' });
  const res = await centeredStack(ctx, blocks, { x: colX(0), w: textW, top: GRID.marginTop, bottom: CANVAS.height - GRID.marginBottom, idPrefix: slide.id });
  const elements = [...res.elements];
  if (hasImage) {
    const box = { x: colX(7), y: GRID.marginTop, w: spanW(5), h: CANVAS.height - GRID.marginTop - GRID.marginBottom };
    elements.push(await ctx.placeImage(slide, box, `${slide.id}-image`));
  }
  return { elements, contentBottom: res.bottom };
}

async function section(ctx, slide) {
  const blocks = [{ id: `${slide.id}-title`, role: 'title', text: slide.title, font: 'heading', size: 'title', bold: true, color: 'background', gapAfter: 20 }];
  if (slide.subtitle) blocks.push({ id: `${slide.id}-subtitle`, role: 'subtitle', text: slide.subtitle, font: 'body', size: 'subheading', color: 'background' });
  const res = await centeredStack(ctx, blocks, { x: colX(0), w: spanW(9), top: GRID.marginTop, bottom: CANVAS.height - GRID.marginBottom, idPrefix: slide.id, barColor: markOnPrimary(ctx.theme) });
  return { background: 'primary', elements: res.elements, contentBottom: res.bottom };
}

async function bullets(ctx, slide, { textCols = 8 } = {}) {
  const elements = await titleBlock(ctx, slide);
  const blocks = [];
  if (slide.subtitle) blocks.push({ id: `${slide.id}-lead`, role: 'subtitle', text: slide.subtitle, font: 'body', size: 'subheading', gapAfter: 26 });
  blocks.push(...bulletBlocks(slide, slide.bullets || []));
  const res = await stack(ctx, blocks, { x: colX(0), y: ZONES.content.y, w: spanW(textCols) });
  return { elements: [...elements, ...res.elements], contentBottom: res.bottom };
}

async function bulletsImage(ctx, slide) {
  const base = await bullets(ctx, slide, { textCols: 6 });
  const box = { x: colX(6), y: ZONES.content.y, w: spanW(6), h: ZONES.content.h };
  base.elements.push(await ctx.placeImage(slide, box, `${slide.id}-image`));
  return base;
}

async function imageFull(ctx, slide) {
  const theme = ctx.theme;
  const dark = luminance(theme.colors.text) < luminance(theme.colors.background) ? 'text' : 'background';
  const light = dark === 'text' ? 'background' : 'text';
  const elements = [await ctx.placeImage(slide, { x: 0, y: 0, w: CANVAS.width, h: CANVAS.height }, `${slide.id}-image`, { bleed: true })];
  elements.push({ id: `${slide.id}-scrim`, type: 'shape', role: 'scrim', x: 0, y: 0, w: CANVAS.width, h: CANVAS.height, fill: dark, opacity: slide.scrimOpacity ?? 0.55 });
  const blocks = [{ id: `${slide.id}-title`, role: 'title', text: slide.title, font: 'heading', size: 'title', bold: true, color: light, gapAfter: 18 }];
  if (slide.subtitle) blocks.push({ id: `${slide.id}-subtitle`, role: 'subtitle', text: slide.subtitle, font: 'body', size: 'subheading', color: light });
  const probe = await stack(ctx, blocks, { x: colX(0), y: 0, w: spanW(8) });
  const top = CONTENT_BOTTOM - probe.bottom;
  const res = await stack(ctx, blocks, { x: colX(0), y: top, w: spanW(8) });
  elements.push(accentBar(`${slide.id}-bar`, top - ZONES.accentBar.h - 22, contrast(theme.colors.accent, theme.colors[dark]) >= 2.2 ? 'accent' : light));
  elements.push(...res.elements);
  return { elements, contentBottom: res.bottom };
}

async function diagram(ctx, slide) {
  const elements = await titleBlock(ctx, slide);
  let boxH = ZONES.content.h;
  let caption = null;
  if (slide.caption) {
    const res = await stack(ctx, [{ id: `${slide.id}-caption`, role: 'caption', text: slide.caption, font: 'body', size: 'body', align: 'center' }], {
      x: colX(0),
      y: 0,
      w: spanW(12),
    });
    const capH = res.elements[0].h;
    boxH -= capH + 24;
    caption = { ...res.elements[0], y: CONTENT_BOTTOM - capH };
  }
  const box = { x: colX(0), y: ZONES.content.y, w: spanW(12), h: boxH };
  elements.push(await ctx.placeDiagram(slide, box, `${slide.id}-diagram`, { align: 'center' }));
  if (caption) elements.push(caption);
  return { elements, contentBottom: caption ? caption.y + caption.h : box.y + box.h };
}

async function diagramText(ctx, slide) {
  const elements = await titleBlock(ctx, slide);
  const blocks = [];
  if (slide.subtitle) blocks.push({ id: `${slide.id}-lead`, role: 'subtitle', text: slide.subtitle, font: 'body', size: 'subheading', gapAfter: 26 });
  blocks.push(...bulletBlocks(slide, slide.bullets || []));
  const res = await stack(ctx, blocks, { x: colX(0), y: ZONES.content.y, w: spanW(4) });
  const box = { x: colX(4), y: ZONES.content.y, w: spanW(8), h: ZONES.content.h };
  const diagramEl = await ctx.placeDiagram(slide, box, `${slide.id}-diagram`, { align: 'center' });
  // A long, flat diagram (a row of steps) is cramped beside the text. Put the text across the
  // top and give the diagram the full width below it, centered in the space that is left.
  if (diagramEl.w / diagramEl.h > 2.5) {
    const top = await stack(ctx, blocks, { x: colX(0), y: ZONES.content.y, w: spanW(10) });
    const y = top.bottom + 48;
    const wide = { x: colX(0), y, w: spanW(12), h: CONTENT_BOTTOM - y };
    const el = await ctx.placeDiagram(slide, wide, `${slide.id}-diagram`, { align: 'center' });
    elements.push(...top.elements, el);
    return { elements, contentBottom: Math.max(top.bottom, el.y + el.h) };
  }
  // Line the diagram up with the text beside it: a short diagram sits level with the text's
  // middle, a tall one starts at the top of the content area like the text does.
  const textMiddle = ZONES.content.y + (res.bottom - ZONES.content.y) / 2;
  diagramEl.y = Math.max(ZONES.content.y, Math.round(textMiddle - diagramEl.h / 2));
  elements.push(...res.elements, diagramEl);
  return { elements, contentBottom: Math.max(res.bottom, diagramEl.y + diagramEl.h) };
}

async function stats(ctx, slide) {
  const elements = await titleBlock(ctx, slide);
  const list = (slide.stats || []).slice(0, 4);
  const n = Math.max(list.length, 1);
  const cols = 12 / (n === 3 ? 3 : n === 4 ? 4 : 2);
  let top = ZONES.content.y;
  if (slide.subtitle) {
    const lead = await stack(ctx, [{ id: `${slide.id}-lead`, role: 'subtitle', text: slide.subtitle, font: 'body', size: 'subheading' }], {
      x: colX(0),
      y: top,
      w: spanW(10),
    });
    elements.push(...lead.elements);
    top = lead.bottom + 44;
  }
  // Measure the numbers first, then set them in the middle of the space that is left,
  // so they do not crowd the top edge and leave the bottom of the slide empty.
  const groups = [];
  for (let i = 0; i < list.length; i += 1) {
    groups.push(
      await stack(
        ctx,
        [
          { id: `${slide.id}-value${i + 1}`, role: 'stat_value', text: list[i].value, font: 'heading', size: 'title', bold: true, color: 'primary', gapAfter: 10 },
          { id: `${slide.id}-label${i + 1}`, role: 'body', text: list[i].label, font: 'body', size: 'body' },
        ],
        { x: colX(i * cols), y: 0, w: spanW(cols) },
      ),
    );
  }
  const groupH = 24 + Math.max(0, ...groups.map((g) => g.bottom));
  const space = CONTENT_BOTTOM - top;
  const start = top + Math.max(0, Math.floor((space - groupH) / 2 - 20));
  let bottom = start;
  groups.forEach((g, i) => {
    const x = colX(i * cols);
    elements.push({ id: `${slide.id}-rule${i + 1}`, type: 'shape', role: 'rule', x, y: start, w: 48, h: 4, fill: 'primary' });
    for (const el of g.elements) elements.push({ ...el, y: el.y + start + 24 });
    bottom = Math.max(bottom, start + 24 + g.bottom);
  });
  return { elements, contentBottom: bottom };
}

async function comparison(ctx, slide) {
  const theme = ctx.theme;
  const elements = await titleBlock(ctx, slide);
  const cols = (slide.columns || []).slice(0, 2);
  const pad = 32;
  const panelW = spanW(6);
  const stacks = [];
  for (let i = 0; i < cols.length; i += 1) {
    const x = colX(i * 6) + pad;
    const blocks = [
      { inPanel: true, id: `${slide.id}-col${i + 1}-heading`, role: 'column_heading', text: cols[i].heading, font: 'heading', size: 'subheading', bold: true, color: 'primary', gapAfter: 20 },
      ...bulletBlocks(slide, cols[i].bullets || [], `col${i + 1}-point`).map((b) => ({ ...b, inPanel: true })),
    ];
    stacks.push(await stack(ctx, blocks, { x, y: ZONES.content.y + pad, w: panelW - pad * 2 }));
  }
  const innerBottom = Math.max(...stacks.map((s) => s.bottom), ZONES.content.y + pad);
  const panelH = innerBottom - ZONES.content.y + pad;
  cols.forEach((_, i) => {
    elements.push({ id: `${slide.id}-panel${i + 1}`, type: 'shape', role: 'panel', x: colX(i * 6), y: ZONES.content.y, w: panelW, h: panelH, fill: 'surface', radius: theme.panelRadius });
  });
  stacks.forEach((s) => elements.push(...s.elements));
  return { elements, contentBottom: ZONES.content.y + panelH };
}

async function quote(ctx, slide) {
  const short = (slide.quote?.text || '').split(/\s+/).length <= 16;
  const blocks = [
    { id: `${slide.id}-quote`, role: 'quote', text: slide.quote?.text || slide.title, font: 'heading', size: short ? 'title' : 'subheading', bold: short, gapAfter: 26 },
  ];
  if (slide.quote?.attribution) blocks.push({ id: `${slide.id}-source`, role: 'attribution', text: slide.quote.attribution, font: 'body', size: 'body', color: 'primary' });
  const res = await centeredStack(ctx, blocks, { x: colX(1), w: spanW(9), top: GRID.marginTop, bottom: CANVAS.height - GRID.marginBottom, idPrefix: slide.id });
  return { elements: res.elements, contentBottom: res.bottom };
}

/** The closing slide uses the primary color, like section dividers, so the deck ends with weight. */
async function closing(ctx, slide) {
  if (ctx.imageFor(slide)) return bulletsImage(ctx, slide);
  const blocks = [{ id: `${slide.id}-title`, role: 'title', text: slide.title, font: 'heading', size: 'title', bold: true, color: 'background', gapAfter: 28 }];
  if (slide.subtitle) blocks.push({ id: `${slide.id}-lead`, role: 'subtitle', text: slide.subtitle, font: 'body', size: 'subheading', color: 'background', gapAfter: 26 });
  const mark = markOnPrimary(ctx.theme);
  blocks.push(...bulletBlocks(slide, slide.bullets || [], 'point', mark).map((b) => ({ ...b, color: 'background' })));
  const res = await centeredStack(ctx, blocks, { x: colX(0), w: spanW(9), top: GRID.marginTop, bottom: CANVAS.height - GRID.marginBottom, idPrefix: slide.id, barColor: mark });
  return { background: 'primary', elements: res.elements, contentBottom: res.bottom };
}

export const LAYOUT_BUILDERS = {
  cover,
  section,
  bullets,
  bullets_image: bulletsImage,
  image_full: imageFull,
  diagram,
  diagram_text: diagramText,
  stats,
  comparison,
  quote,
  closing,
};

/**
 * Builds one slide of the structured description.
 * @returns {Promise<{id, layout, background, elements, metrics}>}
 */
export async function layoutSlide(ctx, slide, layout) {
  const build = LAYOUT_BUILDERS[layout] || bullets;
  const res = await build(ctx, slide);
  const textEls = res.elements.filter((e) => e.type === 'text');
  const bodyLines = textEls.filter((e) => ['body', 'subtitle', 'caption', 'attribution'].includes(e.role)).reduce((n, e) => n + (e.lines || 0), 0);
  const titleEl = textEls.find((e) => e.role === 'title');
  return {
    id: slide.id,
    layout,
    background: res.background || 'background',
    elements: res.elements,
    metrics: {
      bodyLines,
      titleLines: titleEl?.lines || 0,
      contentBottom: Math.round(res.contentBottom),
      overflow: res.contentBottom > CONTENT_BOTTOM + 1,
    },
  };
}

export function luminance(hex) {
  const v = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(hexA, hexB) {
  const a = luminance(hexA);
  const b = luminance(hexB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
