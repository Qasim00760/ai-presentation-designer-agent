// Test doubles: a scripted language model and a local photo source, so the whole pipeline
// (rendering, refinement and export included) can run without network access or keys.
import sharp from 'sharp';

export const SAMPLE_PROMPT = 'A 10 minute pitch to the district education office asking them to fund solar power for 40 rural schools in Karak.';
export const SAMPLE_MATERIAL = `Pilot: 6 schools got 5 kW solar kits in 2025. Load shedding was 9 hours a day before.
After the pilot, classes ran with fans and lights all day. Attendance rose from 71% to 86% in one year.
Each kit costs Rs 1.4 million including batteries. A kit pays for itself in about 4 years through saved diesel.
Plan: 40 schools in three phases over 18 months. Phase 1: 10 schools, Phase 2: 15 schools, Phase 3: 15 schools.
Teachers said: "For the first time, the afternoon class is not lost to the heat."  (Head teacher, GPS Banda Daud Shah)
Ask: Rs 56 million from the district development budget, plus maintenance training for one staff member per school.`;

const slidesV1 = [
  { id: 's1', type: 'cover', title: 'Solar power for 40 rural schools in Karak', subtitle: 'A funding request to the district education office', byline: 'School Energy Pilot Team', visual: { kind: 'image', hint: 'school building with solar panels' } },
  { id: 's2', type: 'bullets', title: 'Power cuts take away teaching time', bullets: ['Load shedding ran for 9 hours every single school day before the pilot started', 'Afternoon classes stopped completely in the summer heat because fans could not run', 'Diesel generators were costly to run and the tanks were often empty', 'Teachers lost time planning around the outages instead of teaching'], visual: { kind: 'image', hint: 'classroom' } },
  { id: 's3', type: 'stats', title: 'The pilot in six schools worked', subtitle: 'One year of results from 2025', stats: [{ value: '86%', label: 'attendance, up from 71%' }, { value: '0 hrs', label: 'of lost class time to power cuts' }, { value: '6', label: 'schools with 5 kW kits' }] },
  { id: 's4', type: 'bullets', title: 'How a school goes solar', bullets: ['Survey the roof and the daily load', 'Install the 5 kW kit and batteries', 'Train one staff member to maintain it', 'Track savings each month'], visual: { kind: 'diagram', hint: 'process' } },
  { id: 's5', type: 'quote', title: 'What teachers said', quote: { text: 'For the first time, the afternoon class is not lost to the heat.', attribution: 'Head teacher, GPS Banda Daud Shah' } },
  { id: 's5b', type: 'section', title: 'The plan for 40 schools', subtitle: 'Three phases, one trained staff member per school', visual: { kind: 'image', hint: 'rural school' } },
  { id: 's6', type: 'bullets', title: 'Rollout in three phases over 18 months', bullets: ['Phase 1: 10 schools', 'Phase 2: 15 schools', 'Phase 3: 15 schools'], visual: { kind: 'diagram', hint: 'timeline' } },
  { id: 's7', type: 'comparison', title: 'Diesel today against solar tomorrow', columns: [{ heading: 'Diesel generator', bullets: ['Fuel bought every week', 'Noise during classes'] }, { heading: 'Solar kit', bullets: ['Pays for itself in about 4 years', 'Quiet and clean power'] }] },
  { id: 's8', type: 'closing', title: 'Our request', bullets: ['Rs 56 million from the district development budget', 'Maintenance training for one staff member per school', 'Start Phase 1 this school year'], visual: { kind: 'none' } },
];

let reviewCount = 0;

export function resetScript() {
  reviewCount = 0;
}

/** A scripted model that answers each agent the way a good model would. */
export async function scriptedModel({ system, user, images }) {
  if (system.includes('You are the orchestrator of a team')) {
    return {
      title: 'Solar power for 40 rural schools',
      purpose: 'Ask the district education office to fund solar kits for 40 schools.',
      audience: 'District education office',
      tone: 'formal and practical',
      key_messages: ['Power cuts cost teaching time', 'The pilot raised attendance', 'The plan is phased and costed'],
      must_include: ['71% to 86% attendance', 'Rs 1.4 million per kit', 'Rs 56 million ask'],
      missing_info: ['exact install dates'],
      slide_count: 8,
      outline: slidesV1.map((s) => ({ purpose: s.type, idea: s.title })),
      visual_plan: 'A process diagram for the install steps, a timeline for the phases, photos on the cover and the problem slide.',
      theme: 'meridian',
    };
  }
  if (system.includes('You are the orchestrator reviewing')) {
    reviewCount += 1;
    if (reviewCount === 1) {
      return { approved: false, summary: 'Close, one slide needs the cost.', notes: [{ slide: 's9', problem: 'The ask does not say what one kit costs.', instruction: 'Add the cost per kit.' }] };
    }
    return { approved: true, summary: 'The draft tells the story in the plan.', notes: [] };
  }
  if (system.includes('You are the content agent in a team')) return { slides: slidesV1 };
  if (system.includes('checking your own draft')) {
    return { changes: ['Kept all eight slides; each carries one idea.'], slides: JSON.parse(user.split('YOUR DRAFT:\n')[1]).slides };
  }
  if (system.includes('The orchestrator reviewed your draft')) {
    const slides = JSON.parse(user.split('CURRENT DRAFT:\n')[1].split('\n\nORCHESTRATOR NOTES')[0]).slides;
    slides[slides.length - 1].bullets = ['Rs 56 million from the district development budget', 'Rs 1.4 million per school kit, batteries included', 'Maintenance training for one staff member per school'];
    return { changes: ['Last slide: added the cost per kit.'], slides };
  }
  if (system.includes('You are the diagram agent in a team')) {
    return {
      reasoning: 'The install steps are a process and the rollout is a sequence of phases.',
      diagrams: [
        { slide: 's4', why: 'Four steps in order read faster as a flow.', layout: 'diagram_text', keep_points: ['Each step is done by the school team with one trained staff member'], caption: '', code: 'flowchart LR\n  A[Roof survey] --> B[Install kit]\n  B --> C[Train staff]\n  C --> D[Track savings]' },
        { slide: 's7', why: 'Phases over time are clearer as a timeline.', layout: 'diagram', keep_points: [], caption: '40 schools over 18 months', code: 'xychart-beta\n  x-axis [Phase 1, Phase 2, Phase 3]\n  y-axis "Schools" 0 --> 20\n  bar [10, 15, 15' },
      ],
    };
  }
  if (system.includes('fixing your own Mermaid code')) {
    return { code: 'xychart-beta\n  x-axis ["Phase 1", "Phase 2", "Phase 3"]\n  y-axis "Schools" 0 --> 20\n  bar [10, 15, 15]' };
  }
  if (system.includes('Decide which slides would really benefit from a supporting photo')) {
    return {
      reasoning: 'The cover and the problem slide are about real schools.',
      look: 'natural daylight, documentary',
      images: [
        { slide: 's1', role: 'cover', queries: ['school solar panels roof', 'rural school building'] },
        { slide: 's2', role: 'panel', queries: ['classroom without electricity', 'students hot classroom'] },
        { slide: 's6', role: 'full', queries: ['rural school building'] },
      ],
    };
  }
  if (system.includes('judging candidate stock photos')) {
    const n = images?.length || 4;
    return {
      scores: Array.from({ length: n }, (_, i) => ({ index: i, relevance: 9 - i, quality: 8, text_space: 6, fit: 7, note: 'clear subject' })),
      best: 0,
      reason: 'Shows the subject plainly in natural light.',
    };
  }
  if (system.includes('looking at rendered slide previews')) return { issues: [] };
  if (system.includes('the last step between a good deck and a professional one')) {
    const targets = JSON.parse(user.split('SLIDES TO FIX:\n')[1].split('\n\nPROBLEMS')[0]);
    return {
      changes: targets.map((t) => `${t.id}: shortened the text`),
      slides: targets.map((t) => ({ ...t, title: t.title.split(' ').slice(0, 7).join(' '), bullets: (t.bullets || []).slice(0, 3).map((b) => b.split(' ').slice(0, 9).join(' ')) })),
    };
  }
  if (system.includes('making the final call before export')) {
    return { approved: true, reasoning: 'Each slide carries one idea in plain words and the story follows the plan.', fixes: [] };
  }
  throw new Error(`No scripted answer for: ${system.slice(0, 80)}`);
}

async function photo(seed, w, h) {
  const hue = (seed * 67) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},45%,62%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360},40%,30%)"/></linearGradient></defs>
  <rect width="100%" height="100%" fill="url(#g)"/>
  <circle cx="${w * 0.7}" cy="${h * 0.35}" r="${Math.min(w, h) * 0.18}" fill="hsl(${(hue + 180) % 360},60%,70%)"/>
  <rect x="${w * 0.55}" y="${h * 0.6}" width="${w * 0.35}" height="${h * 0.25}" fill="hsl(${hue},30%,20%)"/></svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
}

/** A photo source that makes simple generated photos instead of calling a stock service. */
export const localPhotos = {
  name: 'Test photos',
  ready: () => true,
  async search(query, { orientation }) {
    const [w, h] = orientation === 'portrait' ? [1800, 2400] : [2800, 1800];
    const out = [];
    for (let i = 0; i < 4; i += 1) {
      const seed = query.length * 7 + i;
      const small = await sharp(await photo(seed, w, h)).resize(320).jpeg().toBuffer();
      out.push({
        id: `test-${seed}`,
        source: 'Test photos',
        width: w,
        height: h,
        alt: `${query} ${i}`,
        thumbUrl: `data:image/jpeg;base64,${small.toString('base64')}`,
        seed,
        photographer: 'Test',
        pageUrl: 'https://example.com',
      });
    }
    return out;
  },
  async download(c) {
    return photo(c.seed, c.width, c.height);
  },
};
