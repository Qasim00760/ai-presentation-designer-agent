// Turns the structured slide description into HTML and CSS, measures text with real fonts,
// takes preview images of slides and renders Mermaid diagrams. All of it runs in headless Chromium.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withPage } from '../lib/browser.js';
import { CANVAS, DIAGRAM_FONT_PX, FONT_FILES, LINE_HEIGHT, SIZES } from './standard.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FONT_DIR = path.join(here, '..', 'assets', 'fonts');
const MERMAID_FILE = path.join(here, '..', 'assets', 'vendor', 'mermaid.min.js');

const fontCache = new Map();
function fontData(file) {
  if (!fontCache.has(file)) fontCache.set(file, fs.readFileSync(path.join(FONT_DIR, file)).toString('base64'));
  return fontCache.get(file);
}

/** @font-face rules for the theme's fonts, embedded so rendering never depends on the system. */
export function fontCss(theme) {
  const families = [...new Set([theme.fonts.heading, theme.fonts.body])];
  return families
    .flatMap((family) =>
      Object.entries(FONT_FILES[family]).map(
        ([weight, file]) =>
          `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;src:url(data:font/woff2;base64,${fontData(file)}) format('woff2');}`,
      ),
    )
    .join('\n');
}

let mermaidSource = null;
function mermaidJs() {
  if (!mermaidSource) {
    if (!fs.existsSync(MERMAID_FILE)) throw new Error('Mermaid is missing. Run npm install, which copies it to server/assets/vendor.');
    mermaidSource = fs.readFileSync(MERMAID_FILE, 'utf8');
  }
  return mermaidSource;
}

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const BULLET_INDENT = 30; // px reserved on the left of a bullet line for its marker

/** CSS for one text style. Shared by the renderer and the measurer so both agree exactly. */
export function textCss(theme, el) {
  const family = el.font === 'heading' ? theme.fonts.heading : theme.fonts.body;
  const weight = el.bold ? 700 : 400;
  const size = SIZES[el.size] || SIZES.body;
  const lh = LINE_HEIGHT[el.size] || LINE_HEIGHT.body;
  return `font-family:'${family}';font-weight:${weight};font-size:${size}pt;line-height:${lh};`;
}

function baseCss(theme) {
  return `${fontCss(theme)}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:${CANVAS.width}px;height:${CANVAS.height}px;overflow:hidden;-webkit-font-smoothing:antialiased;text-rendering:geometricPrecision}
.slide{position:relative;width:${CANVAS.width}px;height:${CANVAS.height}px;overflow:hidden}
.el{position:absolute}
.t{white-space:pre-wrap;overflow-wrap:break-word;word-break:normal}
.t.bullet{padding-left:${BULLET_INDENT}px}
.t.bullet::before{content:'';position:absolute;left:2px;width:9px;height:9px;background:var(--marker)}
.img{display:block;width:100%;height:100%}
#measure{position:absolute;left:0;top:0;visibility:hidden}
#measure div{position:absolute;left:0;top:0}`;
}

function color(theme, token) {
  return theme.colors[token] || token || theme.colors.text;
}

function elementHtml(theme, el, images) {
  const box = `left:${el.x}px;top:${el.y}px;width:${el.w}px;height:${el.h}px;`;
  if (el.type === 'shape') {
    const radius = el.radius ? `border-radius:${el.radius}px;` : '';
    const opacity = el.opacity !== undefined ? `opacity:${el.opacity};` : '';
    return `<div class="el" data-id="${el.id}" style="${box}background:${color(theme, el.fill)};${radius}${opacity}"></div>`;
  }
  if (el.type === 'image') {
    const src = images?.[el.src];
    const inner = src ? `<img class="img" src="${src}" alt="">` : '';
    return `<div class="el" data-id="${el.id}" data-kind="image" style="${box}">${inner}</div>`;
  }
  const align = el.align === 'center' ? 'text-align:center;' : '';
  const v = el.valign === 'bottom' ? 'display:flex;flex-direction:column;justify-content:flex-end;' : el.valign === 'middle' ? 'display:flex;flex-direction:column;justify-content:center;' : '';
  const lh = (LINE_HEIGHT[el.size] || LINE_HEIGHT.body) * (SIZES[el.size] || SIZES.body) * (4 / 3);
  const marker = el.bullet ? `--marker:${color(theme, el.markerColor || 'primary')};` : '';
  const markerTop = el.bullet ? `<style>[data-id="${el.id}"]::before{top:${(lh - 9) / 2}px}</style>` : '';
  return `${markerTop}<div class="el t${el.bullet ? ' bullet' : ''}" data-id="${el.id}" data-role="${el.role}" style="${box}${textCss(theme, el)}color:${color(theme, el.color)};${align}${v}${marker}">${esc(el.text)}</div>`;
}

/** Full HTML document for one slide of the structured description. */
export function slideHtml(theme, slide, images = {}) {
  const bg = color(theme, slide.background || 'background');
  const body = slide.elements.map((el) => elementHtml(theme, el, images)).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss(theme)}</style></head>
<body><div class="slide" style="background:${bg}">${body}</div></body></html>`;
}

/**
 * Measures text blocks with the deck's real fonts.
 * @param {object} theme
 * @param {Array<{text:string,font:string,size:string,bold?:boolean,width:number,bullet?:boolean}>} items
 * @returns {Promise<Array<{height:number, lines:number, widest:number}>>}
 */
export async function measureTexts(theme, items) {
  if (!items.length) return [];
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss(theme)}</style></head><body><div id="measure">${items
    .map(
      (it, i) =>
        `<div class="t${it.bullet ? ' bullet' : ''}" id="m${i}" style="width:${it.width}px;${textCss(theme, it)}">${esc(it.text)}</div>`,
    )
    .join('')}</div></body></html>`;
  return withPage(async (page) => {
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    return page.evaluate((count) => {
      const out = [];
      for (let i = 0; i < count; i += 1) {
        const node = document.getElementById(`m${i}`);
        const rect = node.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(node);
        const tops = new Set();
        let widest = 0;
        for (const r of range.getClientRects()) {
          if (r.width > 0) {
            tops.add(Math.round(r.top));
            widest = Math.max(widest, r.right - rect.left);
          }
        }
        // Some fonts draw past their line height; the box must hold that too.
        out.push({ height: Math.ceil(Math.max(rect.height, node.scrollHeight)), lines: Math.max(tops.size, node.textContent.trim() ? 1 : 0), widest: Math.ceil(widest) });
      }
      return out;
    }, items.length);
  });
}

/**
 * Renders every slide and returns a PNG for each, plus what the browser actually drew:
 * the boxes, line counts, fonts and colors of each element. The refinement agent checks these.
 */
export async function renderDeck(theme, spec, images, { scale = 1 } = {}) {
  return withPage(
    async (page) => {
      const results = [];
      for (const slide of spec.slides) {
        await page.setContent(slideHtml(theme, slide, images), { waitUntil: 'load' });
        await page.evaluate(() => document.fonts.ready);
        const drawn = await page.evaluate(() => {
          const out = [];
          for (const node of document.querySelectorAll('.el')) {
            const rect = node.getBoundingClientRect();
            const cs = getComputedStyle(node);
            const item = {
              id: node.dataset.id,
              x: rect.left,
              y: rect.top,
              w: rect.width,
              h: rect.height,
              scrollH: node.scrollHeight,
              scrollW: node.scrollWidth,
              color: cs.color,
              background: cs.backgroundColor,
              fontFamily: cs.fontFamily,
              fontSize: cs.fontSize,
            };
            if (node.classList.contains('t')) {
              const range = document.createRange();
              range.selectNodeContents(node);
              const tops = new Set();
              for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top));
              item.lines = tops.size;
            }
            out.push(item);
          }
          return out;
        });
        const png = await page.screenshot({ type: 'png' });
        results.push({ slideId: slide.id, png: Buffer.from(png), drawn });
      }
      return results;
    },
    { width: 1280, height: 720, scale },
  );
}

/** Mermaid theme built from the deck's own color set and body font. */
export function mermaidConfig(theme, box = { w: 960, h: 440 }) {
  const c = theme.colors;
  const palette = [c.primary, c.accent, c.text, c.surface];
  const cScale = {};
  for (let i = 0; i < 12; i += 1) {
    cScale[`cScale${i}`] = i % 2 === 0 ? c.primary : c.surface;
    cScale[`cScaleLabel${i}`] = i % 2 === 0 ? c.background : c.text;
    cScale[`cScalePeer${i}`] = c.primary;
  }
  const pie = {};
  palette.forEach((p, i) => {
    pie[`pie${i + 1}`] = p;
  });
  return {
    startOnLoad: false,
    theme: 'base',
    securityLevel: 'strict',
    fontFamily: theme.fonts.body,
    htmlLabels: false,
    flowchart: { htmlLabels: false, curve: 'basis', padding: 20, nodeSpacing: 50, rankSpacing: 60, useMaxWidth: false, wrappingWidth: 200 },
    xyChart: {
      useMaxWidth: false,
      // Charts are drawn at the size of their box, so their labels keep the body text size.
      width: box.w - 16,
      height: box.h - 16,
      titleFontSize: DIAGRAM_FONT_PX,
      xAxis: { labelFontSize: DIAGRAM_FONT_PX, titleFontSize: DIAGRAM_FONT_PX },
      yAxis: { labelFontSize: DIAGRAM_FONT_PX, titleFontSize: DIAGRAM_FONT_PX },
    },
    pie: { useMaxWidth: false },
    themeVariables: {
      background: 'transparent',
      fontFamily: theme.fonts.body,
      fontSize: `${DIAGRAM_FONT_PX}px`,
      primaryColor: c.surface,
      primaryBorderColor: c.primary,
      primaryTextColor: c.text,
      secondaryColor: c.surface,
      secondaryBorderColor: c.primary,
      secondaryTextColor: c.text,
      tertiaryColor: c.background,
      tertiaryBorderColor: c.primary,
      tertiaryTextColor: c.text,
      lineColor: c.text,
      textColor: c.text,
      mainBkg: c.surface,
      nodeBorder: c.primary,
      clusterBkg: c.background,
      clusterBorder: c.primary,
      titleColor: c.text,
      edgeLabelBackground: c.background,
      pieStrokeColor: c.background,
      pieOuterStrokeColor: c.background,
      pieSectionTextColor: c.background,
      pieSectionTextSize: '0px',
      pieLegendTextSize: `${DIAGRAM_FONT_PX}px`,
      pieOpacity: '1',
      pieTitleTextColor: c.text,
      pieLegendTextColor: c.text,
      pieStrokeWidth: '2px',
      ...pie,
      ...cScale,
      xyChart: {
        backgroundColor: c.background,
        titleColor: c.text,
        xAxisLabelColor: c.text,
        xAxisTitleColor: c.text,
        xAxisTickColor: c.text,
        xAxisLineColor: c.text,
        yAxisLabelColor: c.text,
        yAxisTitleColor: c.text,
        yAxisTickColor: c.text,
        yAxisLineColor: c.text,
        plotColorPalette: [c.primary, c.accent].join(','),
      },
    },
  };
}

/**
 * Renders Mermaid code to a PNG that fits inside a box, using the deck's colors and font.
 * Returns { png, width, height, naturalWidth, naturalHeight, fontScale } or throws with the
 * Mermaid parse error so the diagram agent can fix its code.
 */
export async function renderMermaid(theme, code, box = { w: 1120, h: 420 }, { scale = 2 } = {}) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>${fontCss(theme)}
html,body{margin:0;background:transparent}#wrap{display:inline-block;padding:8px}#wrap svg{display:block}</style></head>
<body><div id="wrap"></div><script>${mermaidJs()}</script></body></html>`;
  return withPage(
    async (page) => {
      await page.setContent(html, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      const result = await page.evaluate(
        async (source, cfg, maxW, maxH) => {
          // eslint-disable-next-line no-undef
          const m = window.mermaid;
          m.initialize(cfg);
          try {
            await m.parse(source);
          } catch (err) {
            return { error: String(err.message || err).split('\n').slice(0, 6).join('\n') };
          }
          const { svg } = await m.render('diagram', source);
          const wrap = document.getElementById('wrap');
          wrap.innerHTML = svg;
          const el = wrap.querySelector('svg');
          // The viewBox is the drawing's true size; width and height attributes can be percentages.
          const vb = (el.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
          let nw = vb.length === 4 && vb[2] > 0 ? Math.ceil(vb[2]) : 0;
          let nh = vb.length === 4 && vb[3] > 0 ? Math.ceil(vb[3]) : 0;
          if (!nw || !nh) {
            const bb = el.getBBox();
            nw = Math.ceil(bb.width);
            nh = Math.ceil(bb.height);
          }
          // Fit inside the box without enlarging, so labels never grow past the body text size.
          const fit = Math.min(maxW / nw, maxH / nh, 1);
          const w = Math.floor(nw * fit);
          const h = Math.floor(nh * fit);
          el.removeAttribute('style');
          el.setAttribute('width', w);
          el.setAttribute('height', h);
          wrap.style.padding = '0';
          return { naturalWidth: nw, naturalHeight: nh, width: w, height: h, fit };
        },
        code,
        mermaidConfig(theme, box),
        box.w,
        box.h,
      );
      if (result.error) {
        const err = new Error(result.error);
        err.mermaid = true;
        throw err;
      }
      const handle = await page.$('#wrap svg');
      const png = await handle.screenshot({ type: 'png', omitBackground: true });
      return { ...result, png: Buffer.from(png), fontScale: result.fit };
    },
    { width: 2400, height: 1600, scale },
  );
}
