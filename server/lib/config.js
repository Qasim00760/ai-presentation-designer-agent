// Reads settings from environment variables. Nothing secret is ever sent to the browser.
// Values are trimmed, because a pasted key often carries a stray space or line break.
const env = Object.fromEntries(Object.entries(process.env).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]));

// Models that the providers have shut down. If one is still set in the environment, the default is used.
const RETIRED_MODELS = new Set([
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-1.5-flash',
]);
const pickModel = (value, fallback) => (value && !RETIRED_MODELS.has(value.trim()) ? value.trim() : fallback);
const num = (value, fallback) => (value !== undefined && value !== '' && !Number.isNaN(Number(value)) ? Number(value) : fallback);

const config = {
  port: num(env.PORT, 8787),
  isVercel: Boolean(env.VERCEL),

  supabase: {
    url: env.SUPABASE_URL || '',
    secretKey: env.SUPABASE_SECRET_KEY || '',
    bucket: env.SUPABASE_BUCKET || 'decks',
  },

  ai: {
    groqKey: env.GROQ_API_KEY || '',
    // The orchestrator makes the most decisions, so it gets the strongest reasoning model and more thinking time.
    groqModel: pickModel(env.GROQ_MODEL, 'openai/gpt-oss-120b'),
    geminiKey: env.GEMINI_API_KEY || '',
    geminiModel: pickModel(env.GEMINI_MODEL, 'gemini-3.5-flash-lite'),
    // Used to look at photos and slide previews. Gemini models read images.
    visionModel: pickModel(env.GEMINI_VISION_MODEL, env.GEMINI_MODEL || 'gemini-3.5-flash-lite'),
  },

  images: {
    pexelsKey: env.PEXELS_API_KEY || '',
    unsplashKey: env.UNSPLASH_ACCESS_KEY || '',
  },

  limits: {
    perVisitorPerDay: num(env.DAILY_DECKS_PER_VISITOR, 5),
    perDay: num(env.DAILY_DECKS_TOTAL, 40),
    refinementPasses: num(env.MAX_REFINEMENT_PASSES, 4),
    contentRevisions: num(env.MAX_CONTENT_REVISIONS, 2),
  },

  // Path to a local Chrome or Chromium for development on Windows or macOS.
  chromePath: env.CHROME_PATH || '',
};

export function connectionStatus() {
  return {
    database: Boolean(config.supabase.url && config.supabase.secretKey),
    groq: Boolean(config.ai.groqKey),
    gemini: Boolean(config.ai.geminiKey),
    pexels: Boolean(config.images.pexelsKey),
    unsplash: Boolean(config.images.unsplashKey),
  };
}

export default config;
