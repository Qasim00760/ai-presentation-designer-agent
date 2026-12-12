// Content agent. Turns the plan and the user's material into a slide by slide draft with short,
// plain text, reviews its own draft (cutting or merging slides that add nothing new), and revises
// it when the orchestrator sends notes back.
import { askJson } from '../lib/llm.js';
import { LIMITS, WRITING_RULES } from '../design/standard.js';
import { clip, deckAsText, normalizeSlide, renumber } from './shared.js';

const SLIDE_FORMAT = `Each slide is one of these types:
- cover: title, subtitle (one line on what the talk is about), byline (presenter, team or date, only if the user gave it)
- section: title and an optional one line subtitle, used to open a new part of a longer deck
- bullets: title, optional subtitle (one lead sentence), and 2 to ${LIMITS.bulletsPerSlide} short points
- stats: title, optional subtitle, and 2 to 4 numbers from the material, each {"value": "42%", "label": "short plain label"}.
  The value is only the number and its unit, at most ${LIMITS.statValueChars} characters, such as "Rs 1.4M", "86%" or "4 years". Everything else goes in the label.
- comparison: title and exactly two columns, each {"heading": "...", "bullets": [1 or 2 short points]}
- quote: a real quote from the material only: {"text": "...", "attribution": "who said it"}
- closing: title (for example the next steps or the ask) and up to 3 short points

Slide JSON:
{"id": "s1", "type": "...", "purpose": "what this slide is for", "title": "...", "subtitle": "...", "byline": "...",
 "bullets": ["..."], "stats": [], "columns": [], "quote": null,
 "visual": {"kind": "none | image | diagram", "hint": "what the visual should show, if any"}}

Text limits:
- Title: at most 8 words and ${LIMITS.titleChars} characters, written as a plain statement of the slide's idea.
- Points: at most ${LIMITS.bulletWords} words each, ideally 6 to 10. No full stops at the end of points.
- At most ${LIMITS.bodyLinesPerSlide} short lines of body text per slide, counting the subtitle.
- One idea per slide. If a slide needs to say two separate things, make two slides.
- The first slide is the cover and the last slide is the closing slide.
- Mark visual.kind "diagram" only when a process, a comparison, a timeline, a structure or numbers would be clearer as a picture. Mark "image" only where a photo really helps. Most slides need neither.`;

const DRAFT_SYSTEM = `You are the content agent in a team that builds professional presentations.
Write a slide by slide draft from the orchestrator's plan and the user's material. This is a draft; it will be reviewed.

${WRITING_RULES}

${SLIDE_FORMAT}

Return JSON: {"slides": [ ... ]}`;

const SELF_REVIEW_SYSTEM = `You are the content agent checking your own draft before handing it over.
Go slide by slide and ask:
- Does this slide earn its place? Does it add something no other slide says? If not, cut it or merge it into another slide.
- Is there exactly one idea on it?
- Is every fact, number and name taken from the user's material? Remove anything invented.
- Is every line short, plain and free of banned words and dash punctuation?
- Does the deck keep the slide count in the plan?

${WRITING_RULES}

${SLIDE_FORMAT}

Return JSON: {"changes": ["one line per change you made, empty if none"], "slides": [the full improved deck]}`;

const REVISE_SYSTEM = `You are the content agent. The orchestrator reviewed your draft and sent notes back.
Apply every note. Keep everything that the notes do not mention. Keep slide ids where the slide stays.

${WRITING_RULES}

${SLIDE_FORMAT}

Return JSON: {"changes": ["one line per note you applied"], "slides": [the full revised deck]}`;

function context(brief, material) {
  return `PLAN FROM THE ORCHESTRATOR:\n${JSON.stringify(brief, null, 2)}\n\nUSER MATERIAL:\n${clip(material) || '(none given; use only the request and the plan)'}`;
}

function toSlides(data) {
  const list = Array.isArray(data?.slides) ? data.slides : [];
  return renumber(list.map((s, i) => normalizeSlide(s, i)).filter((s) => s.title));
}

export async function draft({ brief, material }) {
  const first = await askJson({ role: 'content', system: DRAFT_SYSTEM, user: context(brief, material), temperature: 0.5 });
  const firstSlides = toSlides(first.data);
  if (!firstSlides.length) throw new Error('The content agent returned no slides.');
  // Self review: the agent reads its own draft and cuts or merges anything that does not earn its place.
  const review = await askJson({
    role: 'content',
    system: SELF_REVIEW_SYSTEM,
    user: `${context(brief, material)}\n\nYOUR DRAFT:\n${JSON.stringify({ slides: firstSlides })}`,
    temperature: 0.3,
  });
  const reviewed = toSlides(review.data);
  const slides = reviewed.length >= Math.max(3, firstSlides.length - 4) ? reviewed : firstSlides;
  return {
    slides,
    changes: (review.data.changes || []).map(String).filter(Boolean),
    draftCount: firstSlides.length,
  };
}

export async function revise({ brief, material, slides, notes }) {
  const user = `${context(brief, material)}\n\nCURRENT DRAFT:\n${JSON.stringify({ slides })}\n\nORCHESTRATOR NOTES:\n${notes
    .map((n) => `- ${n.slide || 'whole deck'}: ${n.problem} ${n.instruction}`)
    .join('\n')}`;
  const { data } = await askJson({ role: 'content', system: REVISE_SYSTEM, user, temperature: 0.3 });
  const next = toSlides(data);
  if (!next.length) throw new Error('The content agent returned no slides when revising.');
  return { slides: next, changes: (data.changes || []).map(String).filter(Boolean) };
}

export { deckAsText };
