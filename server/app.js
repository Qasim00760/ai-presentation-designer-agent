// HTTP API for the web app. The browser never sees keys; it only starts decks, asks the
// orchestrator to move them forward, and reads their progress.
import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import config, { connectionStatus } from './lib/config.js';
import store from './lib/store.js';
import { aiReady } from './lib/llm.js';
import { photoProviders } from './lib/providers/index.js';
import { AGENTS, STAGE_AGENT, advance, rebuildFromVersion } from './pipeline.js';
import { LAYOUTS, THEMES } from './design/standard.js';
import { tidy } from './lib/text.js';

const app = express();
app.use(express.json({ limit: '1mb' }));
app.disable('x-powered-by');

const ORDER = ['plan', 'content', 'content_review', 'content_revise', 'diagrams', 'images_plan', 'images', 'assets_review', 'design', 'refine', 'export', 'done'];
const AGENT_FIRST_STAGE = { orchestrator: 'plan', content: 'content', diagram: 'diagrams', image: 'images_plan', design: 'design', refinement: 'refine', export: 'export' };

const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((err) => {
    console.error(err);
    res.status(err.status || 500).json({ error: err.message || 'Something went wrong' });
  });

function visitorHash(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  return crypto.createHash('sha256').update(`deck-visitor:${ip}`).digest('hex').slice(0, 24);
}

/** Status of each agent for the progress view. */
function agentStatus(deck) {
  const stage = deck.stage || 'plan';
  const current = STAGE_AGENT[stage];
  const idx = ORDER.indexOf(stage);
  const log = deck.state?.log || [];
  return AGENTS.map((a) => {
    const first = ORDER.indexOf(AGENT_FIRST_STAGE[a.id]);
    let status = 'waiting';
    if (stage === 'done' || idx > first) status = 'done';
    if (a.id === current && stage !== 'done') status = deck.status === 'error' || deck.status === 'failed' ? 'error' : 'working';
    if (a.id === 'orchestrator' && stage !== 'done' && current !== 'orchestrator' && idx > 0) status = 'watching';
    if (a.id === 'content' && ['content_review'].includes(stage)) status = 'waiting';
    const entries = log.filter((l) => l.agent === a.id);
    return { ...a, status, lastMessage: entries[entries.length - 1]?.message || '' };
  });
}

function deckView(deck) {
  const s = deck.state || {};
  const images = Object.fromEntries(
    Object.entries(s.images || {}).map(([id, v]) => [
      id,
      {
        role: v.role,
        note: v.note,
        chosen: v.chosen
          ? {
              id: v.chosen.id,
              source: v.chosen.source,
              photographer: v.chosen.photographer,
              photographerUrl: v.chosen.photographerUrl,
              pageUrl: v.chosen.pageUrl,
              thumbUrl: v.chosen.thumbUrl,
              reason: v.chosen.reason,
              score: v.chosen.score,
              query: v.chosen.query,
              judgedBy: v.chosen.judgedBy,
            }
          : null,
        considered: (v.considered || []).slice(0, 6),
      },
    ]),
  );
  const diagrams = Object.fromEntries(
    Object.entries(s.diagrams || {}).map(([id, d]) => [id, { kind: d.kind, layout: d.layout, why: d.why, code: d.code, previewUrl: d.previewUrl }]),
  );
  return {
    id: deck.id,
    title: deck.title || s.brief?.title || 'New presentation',
    status: deck.status,
    stage: deck.stage,
    error: deck.error,
    createdAt: deck.created_at,
    updatedAt: deck.updated_at,
    prompt: deck.prompt,
    options: deck.options,
    materialLength: (deck.material || '').length,
    activity: s.activity || '',
    autoRetry: s.autoRetry || 0,
    agents: agentStatus(deck),
    log: s.log || [],
    brief: s.brief || null,
    theme: s.theme ? { id: s.theme, ...THEMES[s.theme] } : null,
    slides: s.content?.slides || [],
    reviews: s.reviews || [],
    diagrams,
    images,
    layouts: s.layouts || {},
    previews: s.previews || null,
    refinement: s.refinement || null,
    export: s.export || null,
    version: s.version || null,
  };
}

app.get(
  '/api/health',
  wrap(async (req, res) => {
    res.json({ ok: true, storage: store.mode, connections: connectionStatus(), ready: aiReady(), photos: photoProviders().map((p) => p.name) });
  }),
);

app.get('/api/themes', (req, res) => {
  res.json({ themes: Object.values(THEMES), layouts: LAYOUTS });
});

app.get('/api/agents', (req, res) => res.json({ agents: AGENTS }));

app.post(
  '/api/decks',
  wrap(async (req, res) => {
    if (!aiReady()) return res.status(503).json({ error: 'The server has no language model key yet. Add GROQ_API_KEY or GEMINI_API_KEY.' });
    const prompt = tidy(req.body?.prompt || '').slice(0, 2000);
    const material = String(req.body?.material || '').slice(0, 60000);
    const clientId = String(req.body?.clientId || '').slice(0, 64);
    const o = req.body?.options || {};
    if (prompt.length < 15) return res.status(400).json({ error: 'Describe the presentation in at least one full sentence.' });
    const options = {
      audience: tidy(o.audience || '').slice(0, 200),
      length: ['short', 'standard', 'long'].includes(o.length) ? o.length : 'standard',
      theme: THEMES[o.theme] ? o.theme : '',
      images: o.images === 'none' ? 'none' : 'photos',
    };
    const ipHash = visitorHash(req);
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    if ((await store.countDecks({ ipHash, since })) >= config.limits.perVisitorPerDay) {
      return res.status(429).json({ error: `You have made ${config.limits.perVisitorPerDay} presentations in the last 24 hours. Please come back tomorrow.` });
    }
    if ((await store.countDecks({ since })) >= config.limits.perDay) {
      return res.status(429).json({ error: 'The free daily limit for this demo has been reached. Please try again tomorrow.' });
    }
    const deck = await store.createDeck({
      client_id: clientId,
      ip_hash: ipHash,
      title: '',
      prompt,
      material,
      options,
      status: 'queued',
      stage: 'plan',
      state: { log: [], activity: 'Waiting to start' },
    });
    res.status(201).json(deckView(deck));
  }),
);

app.get(
  '/api/decks',
  wrap(async (req, res) => {
    const featured = req.query.featured === '1';
    const clientId = String(req.query.clientId || '');
    if (!featured && !clientId) return res.json({ decks: [] });
    res.json({ decks: await store.listDecks({ clientId, featured }) });
  }),
);

app.get(
  '/api/decks/:id',
  wrap(async (req, res) => {
    const deck = await store.getDeck(req.params.id);
    if (!deck) return res.status(404).json({ error: 'Presentation not found' });
    res.json(deckView(deck));
  }),
);

app.post(
  '/api/decks/:id/advance',
  wrap(async (req, res) => {
    const { deck, busy } = await advance(req.params.id);
    res.json({ ...deckView(deck), busy: Boolean(busy) });
  }),
);

app.post(
  '/api/decks/:id/retry',
  wrap(async (req, res) => {
    const deck = await store.getDeck(req.params.id);
    if (!deck) return res.status(404).json({ error: 'Presentation not found' });
    if (!['error', 'failed'].includes(deck.status)) return res.json(deckView(deck));
    const updated = await store.updateDeck(deck.id, { status: 'running', error: null, state: { ...deck.state, errors: 0 } });
    res.json(deckView(updated));
  }),
);

app.get(
  '/api/decks/:id/versions',
  wrap(async (req, res) => {
    res.json({ versions: await store.listVersions(req.params.id) });
  }),
);

app.get(
  '/api/decks/:id/versions/:version',
  wrap(async (req, res) => {
    const row = await store.getVersion(req.params.id, Number(req.params.version));
    if (!row) return res.status(404).json({ error: 'Version not found' });
    res.setHeader('Content-Disposition', `attachment; filename="slide-description-v${row.version}.json"`);
    res.json(row.spec);
  }),
);

app.post(
  '/api/decks/:id/versions/:version/rebuild',
  wrap(async (req, res) => {
    res.json(await rebuildFromVersion(req.params.id, req.params.version));
  }),
);

// Local file storage only. On Vercel the files are served by Supabase Storage.
if (store.mode === 'local files') {
  app.use('/files', express.static(path.join(store.dataDir, 'files'), { fallthrough: false }));
}

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

export default app;
