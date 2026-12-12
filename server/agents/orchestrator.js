// Orchestrator agent. Reads the request, decides what the presentation needs, and checks every
// other agent's work before the pipeline moves on. It sends specific problems back to the agent
// responsible instead of letting weak work continue.
import { askJson } from '../lib/llm.js';
import { languageIssues, similarity, tidy, wordCount } from '../lib/text.js';
import { LIMITS, THEMES, WRITING_RULES, standardAsText } from '../design/standard.js';
import { clip, deckAsText } from './shared.js';

const LENGTHS = { short: [5, 7], standard: [8, 11], long: [12, 15] };

const PLAN_SYSTEM = `You are the orchestrator of a team of AI agents that builds professional presentations.
Before any other agent runs, you read the user's request and material and decide what the presentation needs.

Think like a senior presentation consultant:
- Who is the audience and what should they think or do after the talk?
- What are the three to five messages that matter most, in the order that tells the story?
- Which facts, numbers and names in the material must appear? Never add facts that are not in the material.
- Where would a diagram explain better than text (a process, a comparison, a timeline, a structure, numbers over time)?
- Where would a photo help (the cover, a section opener, a slide about people or places)? Not every slide needs one.

Then check your own plan: every planned slide must carry one idea that no other slide carries. Merge or drop any that do not.

${standardAsText()}

Available themes:
${Object.values(THEMES)
  .map((t) => `- ${t.id}: ${t.description}`)
  .join('\n')}

Return JSON:
{
  "title": "deck title, plain words, at most 8 words, sentence case, no dashes",
  "purpose": "one sentence: what this presentation is for",
  "audience": "who will watch it",
  "tone": "for example: formal and calm, warm and practical",
  "key_messages": ["3 to 5 messages"],
  "must_include": ["facts, numbers, names from the material that must appear"],
  "missing_info": ["things the user did not give that the agents must not invent"],
  "slide_count": number,
  "outline": [{"purpose": "cover | agenda | context | problem | solution | how it works | results | comparison | timeline | team | quote | next steps | closing | other", "idea": "the one idea of this slide"}],
  "visual_plan": "one or two sentences on where diagrams and photos help",
  "theme": "one of: ${Object.keys(THEMES).join(', ')}"
}`;

export async function plan({ prompt, material, options }) {
  const [min, max] = LENGTHS[options.length] || [6, 12];
  const user = `REQUEST:\n${prompt}\n\nAUDIENCE (from the user, may be empty): ${options.audience || ''}\n\nLENGTH: between ${min} and ${max} slides including the cover and the closing slide.\n\nMATERIAL FROM THE USER:\n${clip(material) || '(none given, use only the request)'}`;
  const { data, provider } = await askJson({ role: 'orchestrator', system: PLAN_SYSTEM, user, temperature: 0.3 });
  const count = Math.min(max, Math.max(min, Number(data.slide_count) || Math.round((min + max) / 2)));
  const brief = {
    title: tidy(data.title) || 'Presentation',
    purpose: String(data.purpose || ''),
    audience: String(data.audience || options.audience || ''),
    tone: String(data.tone || 'clear and plain'),
    key_messages: (data.key_messages || []).map(String).slice(0, 6),
    must_include: (data.must_include || []).map(String).slice(0, 20),
    missing_info: (data.missing_info || []).map(String).slice(0, 10),
    slide_count: count,
    outline: (data.outline || []).slice(0, max).map((o) => ({ purpose: String(o.purpose || ''), idea: String(o.idea || '') })),
    visual_plan: String(data.visual_plan || ''),
    theme: options.theme && THEMES[options.theme] ? options.theme : THEMES[data.theme] ? data.theme : 'meridian',
    length: [min, max],
    useImages: options.images !== 'none',
  };
  return { brief, provider };
}

/** Rule checks the orchestrator runs on every content draft before it reads it. */
export function contentRuleIssues(slides, brief) {
  const issues = [];
  const [min, max] = brief.length || [LIMITS.minSlides, LIMITS.maxSlides];
  if (slides.length < min) issues.push({ slide: null, problem: `Only ${slides.length} slides; the plan needs at least ${min}.` });
  if (slides.length > max) issues.push({ slide: null, problem: `${slides.length} slides; the plan allows at most ${max}. Merge slides that repeat an idea.` });
  if (slides[0]?.type !== 'cover') issues.push({ slide: slides[0]?.id || null, problem: 'The first slide must be the cover.' });
  if (slides.length > 2 && slides[slides.length - 1]?.type !== 'closing') issues.push({ slide: slides[slides.length - 1]?.id, problem: 'The last slide must be a closing slide.' });
  for (const s of slides) {
    if (!s.title) issues.push({ slide: s.id, problem: 'Slide has no title.' });
    if (s.title.length > LIMITS.titleChars) issues.push({ slide: s.id, problem: `Title is ${s.title.length} characters; keep it under ${LIMITS.titleChars}.` });
    if ((s.bullets || []).length > LIMITS.bulletsPerSlide) issues.push({ slide: s.id, problem: `${s.bullets.length} points; at most ${LIMITS.bulletsPerSlide}.` });
    for (const b of s.bullets || []) {
      if (wordCount(b) > LIMITS.bulletWords) issues.push({ slide: s.id, problem: `Point "${b.slice(0, 50)}" is ${wordCount(b)} words; keep points under ${LIMITS.bulletWords} words.` });
    }
    if (['bullets', 'closing'].includes(s.type) && !(s.bullets || []).length && !s.subtitle) issues.push({ slide: s.id, problem: 'Content slide has no points.' });
    for (const x of s.stats || []) {
      if (x.value.length > LIMITS.statValueChars) issues.push({ slide: s.id, problem: `Key number "${x.value.slice(0, 40)}" is too long; keep only the number and unit in the value and move the rest to the label.` });
    }
    const colLines = (s.columns || []).reduce((n, c) => n + (c.bullets || []).length, 0);
    if (s.type === 'comparison' && colLines > 4) issues.push({ slide: s.id, problem: 'Two column slide has more than 4 points in total; keep at most 2 per column.' });
    for (const note of languageIssues(s)) issues.push({ slide: s.id, problem: note });
  }
  // A point that repeats another slide adds nothing.
  const seen = [];
  for (const s of slides) {
    for (const b of s.bullets || []) {
      const dup = seen.find((x) => x.slide !== s.id && similarity(x.text, b) >= 0.75);
      if (dup) issues.push({ slide: s.id, problem: `Point "${b.slice(0, 50)}" repeats slide ${dup.slide}.` });
      seen.push({ slide: s.id, text: b });
    }
  }
  return issues;
}

const REVIEW_SYSTEM = `You are the orchestrator reviewing the content agent's draft before design starts.
Compare the draft with the plan and the user's material. Check:
1. Does the deck tell the story in the plan and cover every key message and must include fact?
2. Does every slide carry exactly one idea that no other slide carries?
3. Are any facts, numbers, names or quotes NOT in the user's material? Those must be removed.
4. Is the writing plain and short, the way a person talks to a colleague?
5. Are the problems in the rule check list real? They must all be fixed.

Approve only when the draft is ready for design. When it is not, write specific notes: which slide, what is wrong, and exactly what to change. Do not rewrite the slides yourself.

${WRITING_RULES}

Return JSON: {"approved": true or false, "summary": "one sentence on the draft", "notes": [{"slide": "s3 or null for the whole deck", "problem": "...", "instruction": "..."}]}`;

export async function reviewContent({ brief, slides, material, ruleIssues }) {
  const user = `PLAN:\n${JSON.stringify(brief, null, 2)}\n\nUSER MATERIAL:\n${clip(material, 12000) || '(none)'}\n\nDRAFT:\n${deckAsText(slides)}\n\nRULE CHECK FOUND:\n${
    ruleIssues.length ? ruleIssues.map((i) => `- ${i.slide || 'deck'}: ${i.problem}`).join('\n') : '(nothing)'
  }`;
  const { data } = await askJson({ role: 'orchestrator', system: REVIEW_SYSTEM, user, temperature: 0.2 });
  const notes = (data.notes || [])
    .map((n) => ({ slide: n.slide && n.slide !== 'null' ? String(n.slide) : null, problem: String(n.problem || ''), instruction: String(n.instruction || '') }))
    .filter((n) => n.problem || n.instruction);
  // Rule problems always go back, even if the model missed them.
  for (const issue of ruleIssues) {
    if (!notes.some((n) => n.slide === issue.slide && n.problem === issue.problem)) {
      notes.push({ slide: issue.slide, problem: issue.problem, instruction: 'Fix this so the slide meets the rules.' });
    }
  }
  return { approved: Boolean(data.approved) && notes.length === 0, summary: String(data.summary || ''), notes };
}

/** Checks the diagram and image agents' output against the plan before design starts. */
export function reviewAssets({ slides, diagrams, images }) {
  const notes = [];
  const diagramIds = Object.keys(diagrams || {});
  const imageIds = Object.keys(images || {}).filter((id) => images[id]?.chosen);
  if (diagramIds.length > Math.ceil(slides.length * LIMITS.maxDiagramShare)) {
    notes.push({ agent: 'diagram', problem: `${diagramIds.length} diagrams for ${slides.length} slides is too many.` });
  }
  if (imageIds.length > Math.ceil(slides.length * LIMITS.maxImageShare)) {
    notes.push({ agent: 'image', problem: `${imageIds.length} photos for ${slides.length} slides is too many.` });
  }
  for (const id of diagramIds) {
    if (imageIds.includes(id)) notes.push({ agent: 'image', slide: id, problem: 'Slide has both a diagram and a photo; the diagram stays.' });
  }
  return notes;
}
