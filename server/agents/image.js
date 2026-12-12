// Image agent. Decides which slides would benefit from a photo, searches free stock photo services
// with terms taken from each slide's own content, looks at the candidates, judges them on relevance,
// quality and room for text, and picks one per slide while keeping the whole deck's look consistent.
import { askJson, askVision, visionReady } from '../lib/llm.js';
import { tidy } from '../lib/text.js';
import { analyze, harmonize, inspect } from '../lib/imaging.js';
import { photoProviders } from '../lib/providers/index.js';
import { LIMITS } from '../design/standard.js';
import { deckAsText } from './shared.js';

// Where a photo can sit, and the box it will fill (px on the 1280 x 720 slide).
export const IMAGE_ROLES = {
  cover: { box: { w: 448, h: 592 }, orientation: 'portrait', textOnTop: false },
  panel: { box: { w: 544, h: 420 }, orientation: 'landscape', textOnTop: false },
  full: { box: { w: 1280, h: 720 }, orientation: 'landscape', textOnTop: true },
};

const PLAN_SYSTEM = `You are the image agent in a team that builds professional presentations.
Decide which slides would really benefit from a supporting photo. Good choices: the cover, a section opener,
a slide about people, places, products or a setting. Poor choices: abstract ideas, lists of steps, numbers, quotes.
Pick at most ${Math.round(LIMITS.maxImageShare * 10)} out of every 10 slides, fewer is fine. Never pick a slide that already has a diagram.

For each picked slide:
- "role": "cover" for the cover slide, "full" for a section or statement slide where the photo fills the slide with the title on top,
  "panel" for a slide whose points sit beside the photo.
- "queries": two stock photo search terms of 2 to 4 concrete words drawn from that slide's actual content
  (what is visible in the photo: people, objects, places), not abstract words like "success" or "innovation".
- "look": a few words on the visual style the whole deck should share, the same for every slide (for example: natural light, calm, documentary).

Return JSON: {"reasoning": "why these slides", "look": "shared style", "images": [{"slide": "s1", "role": "cover", "queries": ["...", "..."]}]}`;

const JUDGE_SYSTEM = `You are the image agent judging candidate stock photos for one slide.
For each numbered photo score 0 to 10:
- relevance: does it show what the slide is about, in a way the audience will connect to the slide?
- quality: sharp, well exposed, professional, no watermark, no text in the photo, not a cheesy staged stock pose.
- text_space: is there a calm area where a title could sit and stay readable?
- fit: does it match the deck's shared look described below?
Then pick the single best photo.

Return JSON: {"scores": [{"index": 0, "relevance": 0, "quality": 0, "text_space": 0, "fit": 0, "note": "a few words"}], "best": 0, "reason": "one sentence"}`;

/** Decides which slides get photos and what to search for. */
export async function planImages({ slides, diagrams, brief }) {
  if (!brief.useImages) return { reasoning: 'The user asked for no photos.', look: '', plan: [] };
  if (!photoProviders().length) return { reasoning: 'No photo service key is set, so the deck uses no photos.', look: '', plan: [], missingKey: true };
  const eligible = slides.filter((s) => !diagrams[s.id] && !['stats', 'comparison', 'quote'].includes(s.type));
  const { data } = await askJson({
    role: 'image',
    system: PLAN_SYSTEM,
    user: `DECK PLAN: ${brief.purpose} Audience: ${brief.audience}. Tone: ${brief.tone}.\n\nSLIDES THAT MAY TAKE A PHOTO:\n${deckAsText(eligible)}\n\nSlides with a diagram (never pick): ${Object.keys(diagrams).join(', ') || 'none'}`,
    temperature: 0.3,
  });
  const max = Math.max(1, Math.floor(slides.length * LIMITS.maxImageShare));
  const plan = [];
  for (const item of data.images || []) {
    const slide = eligible.find((s) => s.id === item.slide);
    if (!slide || plan.some((p) => p.slide === slide.id)) continue;
    let role = IMAGE_ROLES[item.role] ? item.role : 'panel';
    if (slide.type === 'cover') role = 'cover';
    if (role === 'cover' && slide.type !== 'cover') role = 'panel';
    if (role === 'full' && !['section', 'bullets', 'closing'].includes(slide.type)) role = 'panel';
    if (role === 'full' && (slide.bullets || []).length > 0 && slide.type !== 'section') role = 'panel';
    const queries = (item.queries || []).map(tidy).filter(Boolean).slice(0, 2);
    if (!queries.length) queries.push(slide.title);
    plan.push({ slide: slide.id, role, queries });
    if (plan.length >= max) break;
  }
  return { reasoning: tidy(data.reasoning), look: tidy(data.look), plan };
}

async function fetchThumb(candidate) {
  const res = await fetch(candidate.thumbUrl);
  if (!res.ok) throw new Error(`thumbnail ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function styleDistance(a, b) {
  if (!a || !b) return 0;
  return Math.min(1, Math.abs(a.brightness - b.brightness) * 1.5 + Math.abs(a.saturation - b.saturation) * 1.5 + Math.abs(a.warmth - b.warmth) * 2);
}

/**
 * Finds and picks the photo for one slide.
 * deckStyle: the average look of photos already chosen, so this pick matches them.
 * @returns {Promise<{chosen: object|null, considered: object[], note: string, buffer?: Buffer}>}
 */
export async function pickImage({ slide, item, look, deckStyle }) {
  const role = IMAGE_ROLES[item.role];
  const providers = photoProviders();
  const seen = new Set();
  let candidates = [];
  for (const query of item.queries) {
    for (const provider of providers) {
      try {
        const found = await provider.search(query, { orientation: role.orientation, perPage: 10 });
        for (const c of found) {
          if (seen.has(c.id)) continue;
          seen.add(c.id);
          candidates.push({ ...c, query, provider });
        }
      } catch (err) {
        // One service failing should not stop the search; the next one is tried.
      }
      if (candidates.length >= 12) break;
    }
  }
  if (!candidates.length) return { chosen: null, considered: [], note: `No photos found for "${item.queries.join('" or "')}".` };

  // Quality gate: the source must have enough pixels for the box it will fill, at the right shape.
  const needW = role.box.w * LIMITS.minImageSharpness;
  const targetRatio = role.box.w / role.box.h;
  candidates = candidates.filter((c) => {
    const cropW = Math.min(c.width, c.height * targetRatio);
    return cropW >= needW;
  });
  if (!candidates.length) return { chosen: null, considered: [], note: 'Every photo found was too small for a sharp result.' };
  candidates = candidates.slice(0, 8);

  // Look at each candidate.
  const looked = [];
  for (const c of candidates) {
    try {
      const thumb = await fetchThumb(c);
      looked.push({ ...c, thumb, stats: await analyze(thumb) });
    } catch {
      // Skip a photo that will not download.
    }
  }
  if (!looked.length) return { chosen: null, considered: [], note: 'Could not download any candidate photos.' };
  const shown = looked.slice(0, 6);

  // Judge with a model that can see the photos; fall back to their descriptions if none is set up.
  let judged = null;
  const context = `SLIDE:\n${deckAsText([slide])}\n\nThe photo is used as: ${item.role === 'full' ? 'a full slide background with the title on top' : item.role === 'cover' ? 'a tall photo beside the cover title' : 'a photo beside the slide points'}.\nShared look for the deck: ${look || 'natural, calm, professional'}.`;
  if (visionReady()) {
    const res = await askVision({
      role: 'image',
      system: JUDGE_SYSTEM,
      user: `${context}\n\nThere are ${shown.length} photos, numbered 0 to ${shown.length - 1} in the order attached.`,
      images: shown.map((c) => ({ buffer: c.thumb, mime: 'image/jpeg' })),
    });
    if (res?.data?.scores) judged = { ...res.data, by: 'looked at the photos' };
  }
  if (!judged) {
    const res = await askJson({
      role: 'image',
      system: `${JUDGE_SYSTEM}\nYou cannot see the photos; judge from each description, size and measured calm space.`,
      user: `${context}\n\n${shown
        .map((c, i) => `${i}: "${c.alt || 'no description'}" ${c.width}x${c.height}, calm space ${(c.stats.quiet * 10).toFixed(1)}/10, detail ${(c.stats.detail * 10).toFixed(1)}/10`)
        .join('\n')}`,
      temperature: 0.1,
    });
    judged = { ...res.data, by: 'read the photo descriptions' };
  }

  const scores = new Map((judged.scores || []).map((s) => [Number(s.index), s]));
  const ranked = shown
    .map((c, i) => {
      const s = scores.get(i) || {};
      const relevance = Number(s.relevance) || 0;
      const quality = ((Number(s.quality) || 5) / 10) * 0.7 + c.stats.detail * 0.3;
      const space = role.textOnTop ? Math.max((Number(s.text_space) || 0) / 10, c.stats.quiet) : 0.5;
      const consistency = deckStyle ? 1 - styleDistance(c.stats, deckStyle) : 1;
      const fit = (Number(s.fit) || 5) / 10;
      const score = (relevance / 10) * 0.5 + quality * 0.2 + space * (role.textOnTop ? 0.15 : 0.05) + ((consistency + fit) / 2) * (role.textOnTop ? 0.15 : 0.25);
      return { candidate: c, score: Math.round(score * 100) / 100, relevance, note: tidy(s.note || '') };
    })
    .sort((a, b) => b.score - a.score);
  // A photo that is off topic is worse than no photo.
  const best = ranked.find((r) => r.relevance >= 5) || null;
  const considered = ranked.map((r) => ({ id: r.candidate.id, source: r.candidate.source, score: r.score, relevance: r.relevance, note: r.note, thumbUrl: r.candidate.thumbUrl }));
  if (!best) return { chosen: null, considered, note: 'No candidate was relevant enough, so the slide stays without a photo.' };

  const c = best.candidate;
  let buffer = await c.provider.download(c, { large: item.role === 'full' });
  const meta = await inspect(buffer);
  if (deckStyle) buffer = await harmonize(buffer, deckStyle, c.stats);
  return {
    chosen: {
      id: c.id,
      source: c.source,
      query: c.query,
      width: meta.width,
      height: meta.height,
      alt: c.alt,
      photographer: c.photographer,
      photographerUrl: c.photographerUrl,
      pageUrl: c.pageUrl,
      thumbUrl: c.thumbUrl,
      stats: c.stats,
      score: best.score,
      reason: tidy(judged.reason || best.note || ''),
      judgedBy: judged.by,
    },
    considered,
    buffer,
    note: `Looked at ${shown.length} photos and picked one from ${c.source} (score ${best.score}).`,
  };
}

/** Average look of the photos picked so far. */
export function deckStyleOf(images) {
  const list = Object.values(images || {})
    .map((i) => i?.chosen?.stats)
    .filter(Boolean);
  if (!list.length) return null;
  const avg = (k) => list.reduce((n, s) => n + s[k], 0) / list.length;
  return { brightness: avg('brightness'), saturation: avg('saturation'), warmth: avg('warmth') };
}
