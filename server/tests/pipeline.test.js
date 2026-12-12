// End to end test: a prompt goes through all seven agents and comes out as a .pptx file whose
// elements are checked one by one. Uses a scripted model and generated photos, so no keys are needed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-test-'));
process.env.DATA_DIR = dir;
for (const k of ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'PEXELS_API_KEY', 'UNSPLASH_ACCESS_KEY']) delete process.env[k];

const { setTestModel } = await import('../lib/llm.js');
const { setTestPhotoProvider } = await import('../lib/providers/index.js');
const { closeBrowser } = await import('../lib/browser.js');
const store = (await import('../lib/store.js')).default;
const { advance } = await import('../pipeline.js');
const { scriptedModel, localPhotos, resetScript, SAMPLE_MATERIAL, SAMPLE_PROMPT } = await import('./fixtures.js');
const { languageIssues, tidy } = await import('../lib/text.js');

setTestModel(scriptedModel);
setTestPhotoProvider(localPhotos);
after(closeBrowser);

test('plain language rules', () => {
  assert.equal(tidy('Fast — and cheap!'), 'Fast, and cheap.');
  assert.equal(tidy('2019–2024'), '2019 to 2024');
  assert.deepEqual(languageIssues({ title: 'We leverage a seamless flow', bullets: [] }).length, 1);
});

test('a prompt becomes a verified, editable presentation', { timeout: 240_000 }, async () => {
  resetScript();
  const deck = await store.createDeck({ client_id: 'test', prompt: SAMPLE_PROMPT, material: SAMPLE_MATERIAL, options: { length: 'standard', images: 'photos', theme: process.env.TEST_THEME || 'meridian' }, status: 'queued', stage: 'plan', state: {} });
  let current = deck;
  const stages = [];
  for (let i = 0; i < 40 && current.status !== 'done'; i += 1) {
    stages.push(current.stage);
    const res = await advance(deck.id);
    current = res.deck;
    assert.notEqual(current.status, 'failed', current.error);
    assert.notEqual(current.status, 'error', current.error);
  }
  assert.equal(current.status, 'done');
  const s = current.state;
  if (process.env.KEEP_TEST_OUTPUT) keepOutput(s);

  // The orchestrator sent the first draft back and the content agent revised it.
  assert.ok(stages.includes('content_revise'));
  assert.equal(s.reviews[0].approved, false);
  assert.match(s.content.slides[s.content.slides.length - 1].bullets.join(' '), /1\.4 million/);

  // The diagram agent fixed its own broken chart code.
  assert.ok(s.diagrams.s4 && s.diagrams.s7);
  assert.equal(s.diagrams.s7.kind, 'chart');

  // Photos only where they help, and never on a diagram slide.
  assert.ok(s.images.s1.chosen && s.images.s2.chosen && s.images.s6.chosen);
  assert.equal(s.images.s4, undefined);

  // Every slide uses the deck's layout system and stays within the text limits.
  for (const slide of s.spec.slides) {
    assert.ok(!slide.metrics.overflow, `${slide.id} overflows`);
    assert.ok(slide.metrics.bodyLines <= 5, `${slide.id} has ${slide.metrics.bodyLines} lines`);
  }
  assert.ok(s.refinement.done);
  // The refinement agent found the crowded slide and fixed it before approving the deck.
  assert.ok(s.refinement.passes.length >= 2);
  assert.ok(s.refinement.passes[0].found.some((f) => f.slide === 's2'));
  assert.ok(s.refinement.finalChecks.fonts.length <= 2);
  assert.ok(s.refinement.finalChecks.sizes.length <= 3);

  // The file was opened and every element was found at its exact position.
  assert.ok(s.export.verification.ok, s.export.verification.problems.join('\n'));
  assert.ok(s.export.verification.textBoxes > 20);
  const versions = await store.listVersions(deck.id);
  assert.ok(versions.length >= 1);

});

function keepOutput(s) {
  {
    fs.mkdirSync(process.env.KEEP_TEST_OUTPUT, { recursive: true });
    fs.copyFileSync(path.join(dir, 'files', s.export.key), path.join(process.env.KEEP_TEST_OUTPUT, s.export.fileName));
    s.previews.urls.forEach((u, i) => fs.copyFileSync(path.join(dir, u.replace('/files/', 'files/')), path.join(process.env.KEEP_TEST_OUTPUT, `slide-${i + 1}.jpg`)));
    fs.writeFileSync(path.join(process.env.KEEP_TEST_OUTPUT, 'log.json'), JSON.stringify(s.log, null, 2));
    fs.writeFileSync(path.join(process.env.KEEP_TEST_OUTPUT, 'spec.json'), JSON.stringify(s.spec, null, 2));
  }
}
