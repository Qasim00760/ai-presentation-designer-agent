// The pipeline. The orchestrator is the only part that decides what runs next: each call to
// advance() runs one step, checks the result, and either moves forward or sends the work back
// to the agent responsible. Every step is short enough for one serverless request.
import store from './lib/store.js';
import config from './lib/config.js';
import * as orchestrator from './agents/orchestrator.js';
import * as contentAgent from './agents/content.js';
import { buildDiagrams } from './agents/diagram.js';
import { deckStyleOf, pickImage, planImages } from './agents/image.js';
import { chooseLayouts, designDeck, relayoutSlides } from './agents/design.js';
import { autoFix, checkDeck, finalReview, forceFit, textFix, visualReview } from './agents/refinement.js';
import { buildPptx, verifyPptx } from './agents/export.js';
import { renderDeck } from './design/render.js';
import { getTheme } from './design/standard.js';
import sharp from 'sharp';

export const AGENTS = [
  { id: 'orchestrator', name: 'Orchestrator', does: 'Plans the deck and reviews every step' },
  { id: 'content', name: 'Content', does: 'Writes the slide by slide draft' },
  { id: 'diagram', name: 'Diagram', does: 'Turns processes and numbers into diagrams' },
  { id: 'image', name: 'Image', does: 'Finds and picks one photo per slide that needs it' },
  { id: 'design', name: 'Design', does: 'Lays out every slide on one grid' },
  { id: 'refinement', name: 'Refinement', does: 'Checks the deck against the standard and fixes it' },
  { id: 'export', name: 'Export', does: 'Builds the editable PowerPoint file' },
];

// Which agent works in each stage, for the progress view.
export const STAGE_AGENT = {
  plan: 'orchestrator',
  content: 'content',
  content_review: 'orchestrator',
  content_revise: 'content',
  diagrams: 'diagram',
  images_plan: 'image',
  images: 'image',
  assets_review: 'orchestrator',
  design: 'design',
  refine: 'refinement',
  export: 'export',
  done: null,
};

// What the progress view says while each stage runs.
const STAGE_ACTIVITY = {
  plan: 'Reading your request and planning the deck',
  content: 'Writing the slide by slide draft',
  content_review: 'Reviewing the draft against the plan',
  content_revise: 'Revising the draft from the review notes',
  diagrams: 'Deciding which slides need a diagram',
  images_plan: 'Deciding which slides need a photo',
  images: 'Searching and judging photos',
  assets_review: 'Checking the diagrams and photos',
  design: 'Laying out every slide on the grid',
  refine: 'Checking every slide against the design standard',
  export: 'Building the PowerPoint file',
  done: '',
};

const IMAGES_PER_STEP = 3;
const LEASE_MS = 290_000;

/** Reads and writes files for one request, caching what it reads. */
function fileAccess() {
  const cache = new Map();
  return {
    async get(key) {
      if (!cache.has(key)) cache.set(key, await store.getFile(key));
      return cache.get(key);
    },
    async put(key, buffer, type) {
      cache.set(key, buffer);
      return store.putFile(key, buffer, type);
    },
  };
}

function logger(state) {
  state.log = state.log || [];
  return (agent, message, kind = 'info', details) => {
    state.log.push({ at: new Date().toISOString(), agent, kind, message, ...(details ? { details } : {}) });
  };
}

async function imageDataUrls(spec, files) {
  const out = {};
  for (const s of spec.slides) {
    for (const el of s.elements.filter((e) => e.type === 'image')) {
      if (out[el.src]) continue;
      const buf = await files.get(el.src);
      out[el.src] = `data:${el.src.endsWith('.png') ? 'image/png' : 'image/jpeg'};base64,${buf.toString('base64')}`;
    }
  }
  return out;
}

/** Renders the deck, saves the preview images and returns what the browser drew. */
async function renderAndSavePreviews({ deck, state, spec, files }) {
  const theme = getTheme(spec.theme);
  const renders = await renderDeck(theme, spec, await imageDataUrls(spec, files));
  const urls = [];
  const small = [];
  for (let i = 0; i < renders.length; i += 1) {
    const jpg = await sharp(renders[i].png).jpeg({ quality: 86 }).toBuffer();
    urls.push(await files.put(`${deck.id}/v${spec.version}/preview-${i + 1}.jpg`, jpg, 'image/jpeg'));
    small.push(await sharp(renders[i].png).resize(960, 540).jpeg({ quality: 80 }).toBuffer());
  }
  state.previews = { version: spec.version, urls, slideIds: spec.slides.map((s) => s.id) };
  return { renders, small };
}

async function saveVersion(deck, state, spec, stage) {
  state.version = spec.version;
  await store.addVersion(deck.id, spec.version, stage, spec);
}

// ---------------- Steps ----------------

const steps = {
  async plan({ deck, state, log }) {
    state.activity = 'Reading your request and planning the deck';
    const { brief } = await orchestrator.plan({ prompt: deck.prompt, material: deck.material, options: deck.options || {} });
    state.brief = brief;
    state.theme = brief.theme;
    log('orchestrator', `Planned ${brief.slide_count} slides for ${brief.audience || 'the audience'}: ${brief.purpose}`, 'decision', {
      key_messages: brief.key_messages,
      theme: getTheme(brief.theme).name,
    });
    return { next: 'content', title: brief.title };
  },

  async content({ deck, state, log }) {
    state.activity = 'Writing the slide by slide draft';
    const res = await contentAgent.draft({ brief: state.brief, material: deck.material });
    state.content = { slides: res.slides, round: 0 };
    log('content', `Wrote a draft of ${res.draftCount} slides, then reviewed it${res.slides.length !== res.draftCount ? ` and kept ${res.slides.length}` : ''}.`, 'info', {
      changes: res.changes,
    });
    return { next: 'content_review' };
  },

  async content_review({ deck, state, log }) {
    state.activity = 'Reviewing the draft against the plan';
    const slides = state.content.slides;
    const ruleIssues = orchestrator.contentRuleIssues(slides, state.brief);
    const review = await orchestrator.reviewContent({ brief: state.brief, slides, material: deck.material, ruleIssues });
    state.reviews = state.reviews || [];
    state.reviews.push({ round: state.content.round, approved: review.approved, summary: review.summary, notes: review.notes });
    if (review.approved) {
      state.content.approved = true;
      log('orchestrator', `Approved the content after ${state.content.round} revision${state.content.round === 1 ? '' : 's'}. ${review.summary}`, 'decision');
      return { next: 'diagrams' };
    }
    if (state.content.round >= config.limits.contentRevisions) {
      state.content.approved = true;
      log('orchestrator', `Approved the content with ${review.notes.length} small notes left for the refinement agent.`, 'decision', { notes: review.notes });
      state.content.openNotes = review.notes;
      return { next: 'diagrams' };
    }
    log('orchestrator', `Sent the draft back to the content agent with ${review.notes.length} note${review.notes.length === 1 ? '' : 's'}.`, 'review', {
      notes: review.notes,
    });
    state.content.notes = review.notes;
    return { next: 'content_revise' };
  },

  async content_revise({ deck, state, log }) {
    state.activity = 'Revising the draft from the review notes';
    const res = await contentAgent.revise({ brief: state.brief, material: deck.material, slides: state.content.slides, notes: state.content.notes });
    state.content.slides = res.slides;
    state.content.round += 1;
    log('content', `Revised the draft (round ${state.content.round}).`, 'fix', { changes: res.changes });
    return { next: 'content_review' };
  },

  async diagrams({ deck, state, log, files }) {
    state.activity = 'Deciding which slides need a diagram';
    const theme = getTheme(state.theme);
    const res = await buildDiagrams({ theme, slides: state.content.slides, onActivity: (a) => (state.activity = a) });
    state.diagrams = res.diagrams;
    for (const [id, png] of Object.entries(res.renders)) {
      state.diagrams[id].previewUrl = await files.put(`${deck.id}/diagrams/${id}.png`, png, 'image/png');
    }
    const count = Object.keys(res.diagrams).length;
    log('diagram', count ? `Made ${count} diagram${count === 1 ? '' : 's'}. ${res.reasoning}` : `No diagrams. ${res.reasoning}`, 'info', { notes: res.log });
    return { next: 'images_plan' };
  },

  async images_plan({ state, log }) {
    state.activity = 'Deciding which slides need a photo';
    const res = await planImages({ slides: state.content.slides, diagrams: state.diagrams || {}, brief: state.brief });
    state.imagePlan = { look: res.look, queue: res.plan, done: [] };
    state.images = {};
    if (res.missingKey) log('image', res.reasoning, 'warn');
    else log('image', res.plan.length ? `Will look for photos for ${res.plan.map((p) => p.slide).join(', ')}. ${res.reasoning}` : `No photos needed. ${res.reasoning}`, 'info');
    return { next: res.plan.length ? 'images' : 'assets_review' };
  },

  async images({ deck, state, log, files }) {
    const queue = state.imagePlan.queue.filter((p) => !state.imagePlan.done.includes(p.slide));
    for (const item of queue.slice(0, IMAGES_PER_STEP)) {
      const slide = state.content.slides.find((s) => s.id === item.slide);
      state.activity = `Searching and judging photos for slide ${item.slide}`;
      const res = await pickImage({ slide, item, look: state.imagePlan.look, deckStyle: deckStyleOf(state.images) });
      state.imagePlan.done.push(item.slide);
      if (!res.chosen) {
        state.images[item.slide] = { role: item.role, chosen: null, considered: res.considered, note: res.note };
        log('image', `${item.slide}: ${res.note}`, 'warn');
        continue;
      }
      const key = `${deck.id}/photos/${item.slide}.jpg`;
      await files.put(key, res.buffer, 'image/jpeg');
      state.images[item.slide] = { role: item.role, chosen: { ...res.chosen, key }, considered: res.considered };
      log('image', `${item.slide}: ${res.note} ${res.chosen.reason}`, 'info');
    }
    const left = state.imagePlan.queue.length - state.imagePlan.done.length;
    return { next: left > 0 ? 'images' : 'assets_review' };
  },

  async assets_review({ state, log }) {
    state.activity = 'Checking the diagrams and photos';
    const notes = orchestrator.reviewAssets({ slides: state.content.slides, diagrams: state.diagrams || {}, images: state.images || {} });
    for (const note of notes) {
      // A slide never carries both; the diagram explains, so it stays.
      if (note.agent === 'image' && note.slide && state.images[note.slide]) state.images[note.slide].chosen = null;
    }
    log('orchestrator', notes.length ? `Checked the visuals and corrected ${notes.length} thing${notes.length === 1 ? '' : 's'}.` : 'Checked the diagrams and photos: all fit the plan.', notes.length ? 'review' : 'decision', notes.length ? { notes } : undefined);
    return { next: 'design' };
  },

  async design({ deck, state, log, files }) {
    state.activity = 'Laying out every slide on the grid';
    const { layouts, notes } = chooseLayouts(state.content.slides, state.diagrams || {}, state.images || {});
    state.layouts = layouts;
    const spec = await designDeck({ deckId: deck.id, themeId: state.theme, slides: state.content.slides, layouts, state, files, version: 1 });
    state.spec = spec;
    await saveVersion(deck, state, spec, 'design');
    state.activity = 'Rendering slide previews';
    await renderAndSavePreviews({ deck, state, spec, files });
    const used = [...new Set(Object.values(layouts))];
    log('design', `Laid out ${spec.slides.length} slides with ${used.length} layouts on one 12 column grid (${getTheme(state.theme).name} theme).`, 'info', notes.length ? { notes } : undefined);
    state.refinement = { passes: [], done: false };
    return { next: 'refine' };
  },

  async refine({ deck, state, log, files }) {
    const pass = state.refinement.passes.length + 1;
    const maxPasses = config.limits.refinementPasses;
    state.activity = `Refinement pass ${pass}: checking every slide`;
    const spec = state.spec;
    const { renders, small } = await renderAndSavePreviews({ deck, state, spec, files });
    const photos = {};
    for (const s of spec.slides.filter((x) => x.layout === 'image_full')) {
      const el = s.elements.find((e) => e.role === 'photo');
      if (el) photos[el.src] = await files.get(el.src);
    }
    const check = await checkDeck({ spec, slides: state.content.slides, renders, themeId: state.theme, photos });
    let issues = check.issues;
    // Notes the orchestrator left open after the content review are part of the first pass.
    if (pass === 1 && state.content.openNotes?.length) {
      for (const n of state.content.openNotes) {
        if (n.slide) issues.push({ slide: n.slide, code: 'review', message: `${n.problem} ${n.instruction}`.trim(), kind: 'text', severity: 'fix' });
      }
    }
    let visual = { issues: [], used: false };
    if (pass <= 2) {
      state.activity = `Refinement pass ${pass}: looking at the rendered slides`;
      visual = await visualReview({ spec, previews: small });
      issues = issues.concat(visual.issues);
    }
    const blocking = issues.filter((i) => i.severity === 'fix');
    const record = { pass, version: spec.version, found: issues.map(({ slide, code, message, severity }) => ({ slide, code, message, severity })), fixes: [], fonts: check.fonts, sizes: check.sizes, looked: visual.used };

    // Nothing left to fix: reason about the deck as a whole before letting it go.
    if (!blocking.length) {
      state.activity = `Refinement pass ${pass}: final read of the whole deck`;
      const review = pass < maxPasses ? await finalReview({ slides: state.content.slides, spec, brief: state.brief }) : { approved: true, reasoning: 'Reached the pass limit with no rule problems left.', fixes: [] };
      if (review.approved) {
        record.approved = true;
        record.reasoning = review.reasoning;
        state.refinement.passes.push(record);
        state.refinement.done = true;
        state.refinement.finalChecks = summarizeChecks(check, spec);
        log('refinement', `Pass ${pass}: every slide meets the standard. ${review.reasoning}`, 'decision');
        return { next: 'export' };
      }
      issues = issues.concat(review.fixes);
      record.found.push(...review.fixes.map(({ slide, code, message, severity }) => ({ slide, code, message, severity })));
    }

    // A pass that finds exactly what the last one found, after fixes that changed nothing, will not get further.
    const last = state.refinement.passes[state.refinement.passes.length - 1];
    const signature = blocking.map((i) => `${i.slide}:${i.code}:${i.message}`).sort().join('|');
    if (last && last.signature === signature && !last.fixes.length) {
      record.signature = signature;
      record.stuck = true;
      state.refinement.passes.push(record);
      state.refinement.done = false;
      state.refinement.finalChecks = summarizeChecks(check, spec);
      state.refinement.open = blocking.map((i) => `${i.slide || 'deck'}: ${i.message}`);
      log('refinement', `Pass ${pass}: ${blocking.length} problem${blocking.length === 1 ? '' : 's'} could not be fixed automatically; they are listed in the quality report.`, 'warn', { open: state.refinement.open });
      return { next: 'export' };
    }
    record.signature = signature;

    // Fix what fell short.
    state.activity = `Refinement pass ${pass}: fixing ${issues.filter((i) => i.severity !== 'advice' || i.kind === 'text').length} problems`;
    let slides = state.content.slides;
    const touched = new Set();
    const auto = autoFix({ slides, spec, issues, state });
    slides = auto.slides;
    auto.touched.forEach((t) => touched.add(t));
    record.fixes.push(...auto.changes);
    const textIssues = issues.filter((i) => i.kind === 'text');
    if (textIssues.length && pass < maxPasses) {
      const res = await textFix({ slides, issues: textIssues, brief: state.brief });
      slides = res.slides;
      res.touched.forEach((t) => touched.add(t));
      record.fixes.push(...res.changes);
    }
    if (pass >= maxPasses) {
      // Last pass: make sure nothing spills out, whatever else is left.
      const forced = forceFit(slides, issues);
      slides = forced.slides;
      forced.touched.forEach((t) => touched.add(t));
      record.fixes.push(...forced.changes);
    }
    state.content.slides = slides;
    const { layouts } = chooseLayouts(slides, state.diagrams || {}, state.images || {});
    state.layouts = layouts;
    state.activity = `Refinement pass ${pass}: laying out the fixed slides again`;
    const next = await relayoutSlides({ deckId: deck.id, themeId: state.theme, spec, slides, layouts, state, files, version: spec.version + 1, ids: [...touched] });
    state.spec = next;
    await saveVersion(deck, state, next, `refinement pass ${pass}`);
    state.refinement.passes.push(record);
    log('refinement', `Pass ${pass}: found ${blocking.length} problem${blocking.length === 1 ? '' : 's'}${visual.issues.length ? ` and ${visual.issues.length} visual note${visual.issues.length === 1 ? '' : 's'}` : ''}, made ${record.fixes.length} fix${record.fixes.length === 1 ? '' : 'es'}.`, 'fix', {
      found: record.found.map((f) => `${f.slide || 'deck'}: ${f.message}`),
      fixes: record.fixes,
    });
    if (pass >= maxPasses + 1) return { next: 'export' };
    return { next: 'refine' };
  },

  async export({ deck, state, log, files }) {
    state.activity = 'Building the PowerPoint file';
    const spec = state.spec;
    let buffer = await buildPptx({ spec, title: state.brief.title, loadImage: (key) => files.get(key) });
    state.activity = 'Checking every element in the file';
    let verification = await verifyPptx(buffer, spec);
    if (!verification.ok) {
      // Build once more; if the problem stays, it is reported, never hidden.
      buffer = await buildPptx({ spec, title: state.brief.title, loadImage: (key) => files.get(key) });
      verification = await verifyPptx(buffer, spec);
    }
    const fileName = `${slugify(state.brief.title)}.pptx`;
    const key = `${deck.id}/export/v${spec.version}/${fileName}`;
    const url = await files.put(key, buffer, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    state.export = { key, url, fileName, version: spec.version, size: buffer.length, verification };
    log(
      'export',
      verification.ok
        ? `Built ${fileName}: ${verification.placed} of ${verification.checked} elements placed at their exact position and size (${verification.textBoxes} text boxes, ${verification.pictures} pictures), all editable.`
        : `Built ${fileName} with ${verification.problems.length} placement problems.`,
      verification.ok ? 'decision' : 'warn',
      verification.ok ? undefined : { problems: verification.problems },
    );
    state.activity = '';
    return { next: 'done' };
  },
};

function summarizeChecks(check, spec) {
  const images = spec.slides.flatMap((s) => s.elements.filter((e) => e.role === 'photo'));
  const diagrams = spec.slides.flatMap((s) => s.elements.filter((e) => e.role === 'diagram'));
  return {
    slides: spec.slides.length,
    fonts: check.fonts,
    sizes: check.sizes,
    maxBodyLines: Math.max(0, ...spec.slides.map((s) => s.metrics.bodyLines)),
    photos: images.length,
    diagrams: diagrams.length,
    minSharpness: images.length ? Math.min(...images.map((i) => i.sharpness)) : null,
    layouts: [...new Set(spec.slides.map((s) => s.layout))],
  };
}

function slugify(s) {
  return (
    String(s || 'presentation')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'presentation'
  );
}

/**
 * Runs the next step for a deck. Returns the updated deck, or { busy: true } when another
 * request is already working on it.
 */
export async function advance(deckId) {
  const deck = await store.getDeck(deckId);
  if (!deck) throw Object.assign(new Error('Deck not found'), { status: 404 });
  if (['done', 'failed'].includes(deck.status)) return { deck };
  if (!(await store.claimDeck(deckId, LEASE_MS))) return { deck, busy: true };
  const state = deck.state || {};
  const log = logger(state);
  const files = fileAccess();
  const stage = deck.stage || 'plan';
  state.stageTimes = state.stageTimes || {};
  state.stageTimes[stage] = state.stageTimes[stage] || { start: new Date().toISOString() };
  await store.updateDeck(deckId, { status: 'running', state: { ...state, activity: STAGE_ACTIVITY[stage] || state.activity || 'Starting' } });
  try {
    const step = steps[stage];
    if (!step) throw new Error(`Unknown stage ${stage}`);
    const res = await step({ deck, state, log, files });
    state.stageTimes[stage].end = new Date().toISOString();
    state.errors = 0;
    state.waits = 0;
    state.autoRetry = 0;
    state.activity = STAGE_ACTIVITY[res.next] ?? '';
    const patch = { stage: res.next, state, status: res.next === 'done' ? 'done' : 'running', error: null };
    if (res.title) patch.title = res.title;
    if (res.next === 'done') patch.summary = buildSummary(state);
    const updated = await store.updateDeck(deckId, patch);
    return { deck: updated };
  } catch (err) {
    const agent = STAGE_AGENT[stage] || 'orchestrator';
    let failed;
    if (err.rateLimited) {
      // Free tier limits reset within a minute: wait and run the same step again.
      state.waits = (state.waits || 0) + 1;
      state.autoRetry = 30;
      failed = state.waits > 8;
      log(agent, 'The free model limit was reached, so the agents pause for 30 seconds and continue.', 'warn');
    } else {
      state.errors = (state.errors || 0) + 1;
      state.autoRetry = state.errors < 3 ? 5 : 0;
      failed = state.errors >= 3;
      log(agent, `Step failed: ${err.message}`, 'error');
    }
    if (failed) state.autoRetry = 0;
    state.activity = err.rateLimited ? 'Waiting for the free model limit to reset' : STAGE_ACTIVITY[stage];
    const updated = await store.updateDeck(deckId, { state, status: failed ? 'failed' : 'error', error: err.message });
    return { deck: updated };
  } finally {
    await store.releaseDeck(deckId);
  }
}

function buildSummary(state) {
  return {
    slides: state.spec?.slides?.length || 0,
    theme: state.theme,
    cover: state.previews?.urls?.[0] || null,
    passes: state.refinement?.passes?.length || 0,
  };
}

/** Rebuilds the .pptx from any saved version of the structured description. */
export async function rebuildFromVersion(deckId, version) {
  const deck = await store.getDeck(deckId);
  if (!deck) throw Object.assign(new Error('Deck not found'), { status: 404 });
  const row = await store.getVersion(deckId, Number(version));
  if (!row) throw Object.assign(new Error('Version not found'), { status: 404 });
  const files = fileAccess();
  const buffer = await buildPptx({ spec: row.spec, title: deck.title || 'Presentation', loadImage: (key) => files.get(key) });
  const verification = await verifyPptx(buffer, row.spec);
  const fileName = `${slugify(deck.title)}-v${row.version}.pptx`;
  const url = await files.put(`${deck.id}/export/v${row.version}/${fileName}`, buffer, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  return { url, fileName, verification };
}
