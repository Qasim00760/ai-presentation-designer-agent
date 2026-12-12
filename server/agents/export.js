// Export agent. Builds a real .pptx file from the structured description: every text box,
// photo, diagram and shape becomes its own editable element at the exact position and size it
// was designed at. It then opens the finished file and checks every element before calling it done.
import { createRequire } from 'node:module';
import JSZip from 'jszip';
import { LINE_HEIGHT, PX_PER_IN, SIZES, getTheme } from '../design/standard.js';
import { BULLET_INDENT } from '../design/render.js';

// pptxgenjs ships its ES build as a .js file without "type": "module", which some Node versions
// refuse to load, so the CommonJS build is used.
const PptxGenJS = createRequire(import.meta.url)('pptxgenjs');

const EMU_PER_PX = 914400 / PX_PER_IN; // 9525
const inch = (px) => px / PX_PER_IN;
const hex = (c) => c.replace('#', '').toUpperCase();

/**
 * @param {{spec: object, title: string, loadImage: (key: string) => Promise<Buffer>}} args
 * @returns {Promise<Buffer>}
 */
export async function buildPptx({ spec, title, loadImage }) {
  const theme = getTheme(spec.theme);
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in, the same 16:9 canvas as the design
  pptx.title = title;
  pptx.company = '';
  pptx.author = 'AI Presentation Designer Agent';
  pptx.theme = { headFontFace: theme.fonts.heading, bodyFontFace: theme.fonts.body };

  for (const s of spec.slides) {
    const slide = pptx.addSlide();
    slide.background = { color: hex(theme.colors[s.background] || theme.colors.background) };
    for (const el of s.elements) {
      const pos = { x: inch(el.x), y: inch(el.y), w: inch(el.w), h: inch(el.h), objectName: el.id };
      if (el.type === 'shape') {
        const radius = el.radius ? inch(el.radius) : 0;
        slide.addShape(radius ? pptx.ShapeType.roundRect : pptx.ShapeType.rect, {
          ...pos,
          fill: { color: hex(theme.colors[el.fill]), transparency: el.opacity !== undefined ? Math.round((1 - el.opacity) * 100) : 0 },
          line: { type: 'none' },
          ...(radius ? { rectRadius: radius } : {}),
        });
      } else if (el.type === 'image') {
        const buf = await loadImage(el.src);
        const mime = el.src.endsWith('.png') ? 'image/png' : 'image/jpeg';
        slide.addImage({ ...pos, data: `${mime};base64,${buf.toString('base64')}`, altText: el.alt || el.role });
      } else {
        const size = SIZES[el.size] || SIZES.body;
        slide.addText(el.text, {
          ...pos,
          fontFace: el.font === 'heading' ? theme.fonts.heading : theme.fonts.body,
          fontSize: size,
          bold: Boolean(el.bold),
          color: hex(theme.colors[el.color] || theme.colors.text),
          align: el.align || 'left',
          valign: el.valign || 'top',
          margin: 0,
          lineSpacing: Math.round(size * (LINE_HEIGHT[el.size] || LINE_HEIGHT.body) * 100) / 100,
          paraSpaceBefore: 0,
          paraSpaceAfter: 0,
          fit: 'none',
          wrap: true,
          ...(el.bullet ? { bullet: { characterCode: '25A0', indent: BULLET_INDENT * 0.75 } } : {}),
        });
      }
    }
  }
  const raw = await pptx.write({ outputType: 'nodebuffer' });
  return colorBullets(Buffer.from(raw), theme, spec);
}

/** pptxgenjs cannot color a bullet, so each marker's color and size are written into the slide XML. */
async function colorBullets(buffer, theme, spec) {
  const zip = await JSZip.loadAsync(buffer);
  const markerFor = new Map();
  for (const s of spec.slides) for (const el of s.elements) if (el.bullet) markerFor.set(el.id, theme.colors[el.markerColor || 'primary']);
  for (const name of Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))) {
    const xml = await zip.file(name).async('string');
    const next = xml.replace(/<p:sp>[\s\S]*?<\/p:sp>/g, (part) => {
      const id = part.match(/<p:cNvPr[^>]*name="([^"]*)"/)?.[1];
      const color = markerFor.get(id);
      if (!color) return part;
      const marker = `<a:buClr><a:srgbClr val="${hex(color)}"/></a:buClr><a:buSzPct val="55000"/><a:buFont typeface="Arial"/>`;
      return part.replace(/(<a:buSzPct[^>]*\/>)?(<a:buFont[^>]*\/>)?<a:buChar /g, `${marker}<a:buChar `);
    });
    zip.file(name, next);
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

const attr = (xml, tag, name) => {
  const m = xml.match(new RegExp(`<${tag}[^>]*\\s${name}="(-?\\d+)"`));
  return m ? Number(m[1]) : null;
};

/**
 * Opens the finished file and checks that every element of the description is there, as its own
 * element, at the exact position and size, with the right text.
 */
export async function verifyPptx(buffer, spec) {
  const zip = await JSZip.loadAsync(buffer);
  const slideFiles = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]));
  const problems = [];
  let checked = 0;
  let placed = 0;
  let textBoxes = 0;
  let pictures = 0;
  if (slideFiles.length !== spec.slides.length) problems.push(`The file has ${slideFiles.length} slides; the design has ${spec.slides.length}.`);
  for (let i = 0; i < Math.min(slideFiles.length, spec.slides.length); i += 1) {
    const xml = await zip.file(slideFiles[i]).async('string');
    // Split the slide into its shapes and pictures.
    const parts = xml.match(/<p:(sp|pic)>[\s\S]*?<\/p:\1>/g) || [];
    const byName = new Map();
    for (const part of parts) {
      const name = part.match(/<p:cNvPr[^>]*name="([^"]*)"/)?.[1];
      if (name) byName.set(name, part);
    }
    for (const el of spec.slides[i].elements) {
      checked += 1;
      const part = byName.get(el.id);
      if (!part) {
        problems.push(`${spec.slides[i].id}: ${el.id} is missing from the file.`);
        continue;
      }
      const got = { x: attr(part, 'a:off', 'x'), y: attr(part, 'a:off', 'y'), w: attr(part, 'a:ext', 'cx'), h: attr(part, 'a:ext', 'cy') };
      const want = { x: el.x * EMU_PER_PX, y: el.y * EMU_PER_PX, w: el.w * EMU_PER_PX, h: el.h * EMU_PER_PX };
      const off = Object.keys(want).filter((k) => Math.abs(got[k] - want[k]) > 2 * EMU_PER_PX * 0.01 + 100);
      if (off.length) {
        problems.push(`${spec.slides[i].id}: ${el.id} is off by ${off.map((k) => `${k} ${((got[k] - want[k]) / EMU_PER_PX).toFixed(2)}px`).join(', ')}.`);
        continue;
      }
      if (el.type === 'text') {
        const text = (part.match(/<a:t>([^<]*)<\/a:t>/g) || []).map((t) => t.slice(5, -6)).join('');
        const clean = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/\s+/g, ' ').trim();
        if (clean(text) !== clean(el.text)) {
          problems.push(`${spec.slides[i].id}: ${el.id} text differs from the design.`);
          continue;
        }
        if (!part.includes('<p:txBody>')) {
          problems.push(`${spec.slides[i].id}: ${el.id} is not an editable text box.`);
          continue;
        }
        textBoxes += 1;
      }
      if (el.type === 'image') {
        if (!part.startsWith('<p:pic>')) {
          problems.push(`${spec.slides[i].id}: ${el.id} is not a picture element.`);
          continue;
        }
        pictures += 1;
      }
      placed += 1;
    }
  }
  return { ok: problems.length === 0, checked, placed, textBoxes, pictures, problems };
}
