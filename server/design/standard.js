// The design standard every slide must meet. Every agent reads its rules from here,
// so no agent has its own idea of what looks good.
//
// Canvas: 1280 x 720 px, which is exactly 13.333 x 7.5 in (16:9) at 96 px per inch.
// Positions are stored in px and converted to inches only when the .pptx file is written.

export const CANVAS = { width: 1280, height: 720 };
export const PX_PER_IN = 96;

// One layout system for the whole deck: a 12 column grid with fixed margins.
export const GRID = {
  columns: 12,
  marginX: 80,
  marginTop: 64,
  marginBottom: 64,
  gutter: 32,
};
const COL_W = (CANVAS.width - GRID.marginX * 2 - GRID.gutter * (GRID.columns - 1)) / GRID.columns; // 64

/** Left edge of column i (0 based). */
export const colX = (i) => GRID.marginX + i * (COL_W + GRID.gutter);
/** Width of n columns including the gutters between them. */
export const spanW = (n) => n * COL_W + (n - 1) * GRID.gutter;

// Fixed zones that every content slide shares.
export const ZONES = {
  accentBar: { x: GRID.marginX, y: GRID.marginTop, w: 56, h: 6 },
  title: { x: GRID.marginX, y: 88, w: spanW(10), h: 112 },
  content: { x: GRID.marginX, y: 224, w: spanW(12), h: CANVAS.height - GRID.marginBottom - 224 },
};
export const CONTENT_BOTTOM = ZONES.content.y + ZONES.content.h; // 656

// Diagram labels use the body size, so a diagram never adds a fourth text size.
export const DIAGRAM_FONT_PX = 24;
export const MIN_DIAGRAM_LABEL_PX = 20;

// Exactly three font sizes in the whole deck, in points.
export const SIZES = { title: 36, subheading: 22, body: 18 };
export const LINE_HEIGHT = { title: 1.12, subheading: 1.3, body: 1.4 };
export const PARAGRAPH_GAP = 18; // px between stacked text blocks

// Hard limits on text.
export const LIMITS = {
  titleChars: 60,
  titleLines: 2,
  bodyLinesPerSlide: 5,
  bulletsPerSlide: 5,
  bulletWords: 14,
  statsPerSlide: 4,
  statValueChars: 14, // a key number reads at a glance: "Rs 1.4M", "86%", "4 years"
  minSlides: 4,
  maxSlides: 16,
  maxImageShare: 0.5, // at most half the slides carry a photo
  maxDiagramShare: 0.34, // at most a third of the slides carry a diagram
  minImageSharpness: 1.5, // source pixels per displayed pixel
  minContrast: 4.5,
  minContrastLarge: 3,
};

// Words the content must never use, and punctuation it must avoid.
export const BANNED_WORDS = [
  'unlock', 'unlocks', 'unlocking', 'revolutionize', 'revolutionizes', 'revolutionizing', 'revolutionary',
  'seamless', 'seamlessly', 'cutting edge', 'cutting-edge', 'leverage', 'leverages', 'leveraging',
  'robust', 'delve', 'delves', 'delving', 'empower', 'empowers', 'empowering', 'game changer',
  'game-changer', 'game changing', 'elevate', 'elevates', 'elevating', 'synergy', 'paradigm',
  'harness', 'harnessing', 'supercharge', 'unleash', 'transformative', 'groundbreaking', 'next-level',
  'world-class', 'best-in-class', 'holistic', 'journey', 'landscape', 'realm', 'tapestry', 'embark',
];

// Each theme is one fixed color set and one font pair. Fonts are chosen so that the
// file looks the same in PowerPoint: the previews use metric twins of Office fonts
// (Arimo for Arial, Carlito for Calibri, Gelasio for Georgia), and the .pptx names the Office font.
export const THEMES = {
  meridian: {
    id: 'meridian',
    name: 'Meridian',
    description: 'Crisp white with a deep blue, for business and technical talks.',
    colors: { background: '#FFFFFF', text: '#17202B', primary: '#1D5FA8', accent: '#E0A12B', surface: '#EEF3F9' },
    fonts: { heading: 'Arial', body: 'Arial' },
    headingWeight: 700,
    imageRadius: 0,
    panelRadius: 4,
  },
  editorial: {
    id: 'editorial',
    name: 'Editorial',
    description: 'Warm paper tones and a serif title, for reports, research and education.',
    colors: { background: '#F7F3EC', text: '#221F1B', primary: '#8C3B26', accent: '#2F5D50', surface: '#ECE4D6' },
    fonts: { heading: 'Georgia', body: 'Calibri' },
    headingWeight: 700,
    imageRadius: 0,
    panelRadius: 2,
  },
  midnight: {
    id: 'midnight',
    name: 'Midnight',
    description: 'Dark background with bright blue, for product demos and pitches.',
    colors: { background: '#10151D', text: '#EEF1F5', primary: '#6AA5FF', accent: '#F2C14E', surface: '#1C2430' },
    fonts: { heading: 'Arial', body: 'Arial' },
    headingWeight: 700,
    imageRadius: 14,
    panelRadius: 14,
  },
  grove: {
    id: 'grove',
    name: 'Grove',
    description: 'Soft white with forest green, for health, education and community topics.',
    colors: { background: '#FBFBF7', text: '#1C2A22', primary: '#2E6B4E', accent: '#C9822B', surface: '#E6EEE8' },
    fonts: { heading: 'Calibri', body: 'Calibri' },
    headingWeight: 700,
    imageRadius: 12,
    panelRadius: 12,
  },
};

// Office font name -> the open font file used for previews and measuring.
export const FONT_FILES = {
  Arial: { 400: 'arimo-latin-400-normal.woff2', 700: 'arimo-latin-700-normal.woff2' },
  Calibri: { 400: 'carlito-latin-400-normal.woff2', 700: 'carlito-latin-700-normal.woff2' },
  Georgia: { 400: 'gelasio-latin-400-normal.woff2', 700: 'gelasio-latin-700-normal.woff2' },
};

// The layouts the design agent may choose from. Every one is built on the same grid.
export const LAYOUTS = {
  cover: { label: 'Cover', image: 'optional', diagram: false },
  section: { label: 'Section divider', image: false, diagram: false },
  bullets: { label: 'Title and points', image: false, diagram: false },
  bullets_image: { label: 'Points with photo', image: 'required', diagram: false },
  image_full: { label: 'Full photo with statement', image: 'required', diagram: false },
  diagram: { label: 'Diagram', image: false, diagram: 'required' },
  diagram_text: { label: 'Diagram with points', image: false, diagram: 'required' },
  stats: { label: 'Key numbers', image: false, diagram: false },
  comparison: { label: 'Two columns', image: false, diagram: false },
  quote: { label: 'Quote', image: false, diagram: false },
  closing: { label: 'Closing', image: 'optional', diagram: false },
};

export function getTheme(id) {
  return THEMES[id] || THEMES.meridian;
}

/** The rules as plain text, for agent prompts. */
export function standardAsText() {
  return [
    'Design standard for every slide:',
    '1. One fixed layout system: same margins, same title position, same content area on every slide.',
    '2. Two font families at most and exactly three sizes: title, subheading, body.',
    '3. One fixed color set: background, text, primary, and up to two accents. No color appears on one slide alone.',
    `4. One short heading (${LIMITS.titleChars} characters at most) and no more than ${LIMITS.bodyLinesPerSlide} short lines of body text per slide.`,
    '5. One clear idea per slide. A slide that says two separate things becomes two slides.',
    '6. Every element sits on the same invisible 12 column grid across the deck.',
    '7. Deliberate empty space around the content. Nothing is stretched to fill the slide.',
    '8. Images share one crop style and one corner style, with enough contrast behind any text on top.',
    '9. No stretched, blurry or low quality images.',
    '10. Diagrams use the same color set as the rest of the deck.',
  ].join('\n');
}

export const WRITING_RULES = [
  'Write the way a person explains something to a colleague: short sentences, everyday words.',
  `Never use these words: ${BANNED_WORDS.filter((w) => !w.includes('-')).join(', ')}.`,
  'Never use dash punctuation (no em dash, no en dash, no spaced hyphen). Use a comma, a colon or a new sentence.',
  'No emoji, no exclamation marks, no hashtags, no marketing slogans, no filler such as "in today\'s world".',
  'No placeholder text such as TBD, lorem ipsum, [name] or XX.',
  'Write titles in sentence case: capitalise only the first word and names, for example "Pick accuracy is up" and not "Pick Accuracy Is Up".',
  'Spell out a short form the first time unless the audience uses it every day, for example "warehouse management system" before "WMS".',
  'Only state facts and numbers that come from the user\'s prompt or material. Never invent statistics, names, dates or quotes.',
].join('\n');
