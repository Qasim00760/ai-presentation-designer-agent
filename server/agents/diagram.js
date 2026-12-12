// Diagram agent. Decides which slides would be clearer as a diagram, writes Mermaid code for
// them, renders each one to PNG in the deck's colors, and fixes its own code when Mermaid
// rejects it or when the drawing is too busy to read on a slide.
import { askJson } from '../lib/llm.js';
import { tidy } from '../lib/text.js';
import { renderMermaid } from '../design/render.js';
import { DIAGRAM_FONT_PX, LIMITS, MIN_DIAGRAM_LABEL_PX, spanW } from '../design/standard.js';
import { deckAsText } from './shared.js';

const MERMAID_RULES = `Mermaid rules:
- Allowed diagram types only:
  * "flowchart LR" or "flowchart TD" for a process, a sequence of steps, a structure or a timeline (one node per date or phase, left to right)
  * "xychart-beta" with one bar series for numbers that the slide states, for example: xychart-beta / x-axis [Q1, Q2, Q3] / y-axis "Orders" 0 --> 100 / bar [30, 45, 62]
  * "pie" for shares of a whole that add up to 100, at most 4 slices
- A flowchart has 3 to 7 nodes, each label at most 4 words. Two boxes and an arrow say nothing the text does not, so skip that slide. Use node shapes A[Label] and decisions B{Question?} only.
- Labels in plain words. No styling, no classDef, no style lines, no colors, no icons, no emoji, no HTML, no quotes inside labels, no dash punctuation.
- Only facts and numbers from the slide. Never invent data for a chart.`;

const PICK_SYSTEM = `You are the diagram agent in a team that builds professional presentations.
Read the approved deck and decide which slides would be clearer as a diagram instead of plain text: a process, a comparison, a timeline, a structure or numbers.
Not every slide needs one. Pick at most ${Math.max(1, Math.round(LIMITS.maxDiagramShare * 10))} out of every 10 slides, and only where a diagram explains better than words.
Never pick the cover, a section, a quote or the closing slide.

${MERMAID_RULES}

For each picked slide also decide:
- "layout": "diagram_text" when 1 to 3 short points should stay beside the diagram, or "diagram" when the diagram stands alone with an optional one line caption.
- "keep_points": the points (copied from the slide, at most 3) that stay beside it, empty for "diagram".
- "caption": one short line for the "diagram" layout, or empty.

Return JSON: {"reasoning": "one or two sentences on why these slides and not others", "diagrams": [{"slide": "s4", "why": "...", "layout": "...", "keep_points": [], "caption": "", "code": "flowchart LR\\n  A[...] --> B[...]"}]}`;

const FIX_SYSTEM = `You are the diagram agent fixing your own Mermaid code.
${MERMAID_RULES}
Return JSON: {"code": "the corrected Mermaid code"}`;

function cleanCode(code) {
  return String(code || '')
    .replace(/^```(?:mermaid)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .replace(/^\s*(style|classDef|class|linkStyle)\s.*$/gim, '')
    .replace(/[–—]/g, ' ')
    .trim();
}

function kindOf(code) {
  const first = code.split('\n')[0].trim().toLowerCase();
  if (first.startsWith('xychart')) return 'chart';
  if (first.startsWith('pie')) return 'pie';
  if (first.startsWith('flowchart') || first.startsWith('graph')) return 'flowchart';
  return 'other';
}

function nodeCount(code) {
  const ids = new Set();
  for (const m of code.matchAll(/\b([A-Za-z][\w]*)\s*[[({]/g)) ids.add(m[1]);
  return ids.size;
}

/**
 * Renders the code and checks that it can be read on a slide. Returns the render or the
 * problem to fix. A label smaller than about 14 px on the slide is too small to read.
 */
async function tryRender(theme, code, layout) {
  const box = layout === 'diagram_text' ? { w: spanW(8), h: 432 } : { w: spanW(12), h: 380 };
  try {
    const out = await renderMermaid(theme, code, box);
    if (DIAGRAM_FONT_PX * out.fit < MIN_DIAGRAM_LABEL_PX) {
      return { problem: `The diagram is too wide or tall to read at slide size (labels would be ${Math.round(DIAGRAM_FONT_PX * out.fit)} px). Use fewer nodes or shorter labels.` };
    }
    if (kindOf(code) === 'other') return { problem: 'Use only flowchart, xychart-beta or pie.' };
    return { out };
  } catch (err) {
    if (err.mermaid) return { problem: `Mermaid could not read the code: ${err.message}` };
    throw err;
  }
}

/**
 * Picks the slides, writes and renders the diagrams.
 * @returns {Promise<{reasoning: string, diagrams: object, log: string[], renders: object}>}
 */
export async function buildDiagrams({ theme, slides, onActivity = () => {} }) {
  const eligible = slides.filter((s) => !['cover', 'section', 'quote', 'closing'].includes(s.type));
  if (!eligible.length) return { reasoning: 'No slide needs a diagram.', diagrams: {}, log: [], renders: {} };
  const hinted = slides.filter((s) => s.visual?.kind === 'diagram').map((s) => s.id);
  const { data } = await askJson({
    role: 'diagram',
    system: PICK_SYSTEM,
    user: `DECK:\n${deckAsText(slides)}\n\nThe content agent suggested diagrams for: ${hinted.join(', ') || 'none'}. Use your own judgment.`,
    temperature: 0.2,
  });
  const maxCount = Math.max(1, Math.floor(slides.length * LIMITS.maxDiagramShare));
  const picks = (data.diagrams || [])
    .filter((d) => eligible.some((s) => s.id === d.slide))
    .slice(0, maxCount);
  const diagrams = {};
  const renders = {};
  const log = [];
  for (const pick of picks) {
    const slide = slides.find((s) => s.id === pick.slide);
    let layout = pick.layout === 'diagram' ? 'diagram' : 'diagram_text';
    let code = cleanCode(pick.code);
    if (kindOf(code) === 'flowchart' && nodeCount(code) < 3) {
      log.push(`${slide.id}: dropped the diagram, a flowchart with fewer than 3 steps explains nothing the text does not.`);
      continue;
    }
    onActivity(`Rendering a diagram for slide ${slide.id}`);
    let attempt = await tryRender(theme, code, layout);
    // Too small to read beside the text: try the full width before rewriting the code.
    if (attempt.problem && layout === 'diagram_text' && !attempt.problem.startsWith('Mermaid')) {
      const wide = await tryRender(theme, code, 'diagram');
      if (!wide.problem) {
        log.push(`${slide.id}: too small beside the text, so the diagram gets the full width.`);
        layout = 'diagram';
        attempt = wide;
      }
    }
    // Reason about its own output: if the render failed or is too busy, fix the code and try again.
    for (let tries = 0; attempt.problem && tries < 2; tries += 1) {
      log.push(`${slide.id}: ${attempt.problem.split('\n')[0]} Rewriting the code.`);
      const fix = await askJson({
        role: 'diagram',
        system: FIX_SYSTEM,
        user: `SLIDE:\n${deckAsText([slide])}\n\nCODE:\n${code}\n\nPROBLEM:\n${attempt.problem}`,
        temperature: 0.1,
      });
      code = cleanCode(fix.data.code);
      attempt = await tryRender(theme, code, layout);
    }
    if (attempt.problem) {
      log.push(`${slide.id}: dropped the diagram after two fixes did not work.`);
      continue;
    }
    diagrams[slide.id] = {
      code,
      kind: kindOf(code),
      nodes: nodeCount(code),
      layout,
      why: tidy(pick.why),
      keepPoints: (pick.keep_points || []).map(tidy).filter(Boolean).slice(0, 3),
      caption: layout === 'diagram' ? tidy(pick.caption) || (pick.keep_points?.length === 1 ? tidy(pick.keep_points[0]) : '') : '',
      natural: { w: attempt.out.naturalWidth, h: attempt.out.naturalHeight },
    };
    renders[slide.id] = attempt.out.png;
    log.push(`${slide.id}: ${diagrams[slide.id].kind === 'flowchart' ? `flowchart with ${diagrams[slide.id].nodes} steps` : diagrams[slide.id].kind}. ${diagrams[slide.id].why}`);
  }
  return { reasoning: tidy(data.reasoning), diagrams, log, renders };
}
