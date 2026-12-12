// Makes a presentation from the command line, running the same pipeline as the web app.
// Usage: npm run deck -- "What the presentation is for" [path/to/notes.txt] [theme]
import fs from 'node:fs';
import store from '../lib/store.js';
import { advance } from '../pipeline.js';
import { closeBrowser } from '../lib/browser.js';

const [prompt, notesFile, theme = ''] = process.argv.slice(2);
if (!prompt) {
  console.log('Usage: npm run deck -- "What the presentation is for" [notes.txt] [meridian|editorial|midnight|grove]');
  process.exit(1);
}
const material = notesFile ? fs.readFileSync(notesFile, 'utf8') : '';
let deck = await store.createDeck({ client_id: 'cli', prompt, material, options: { length: 'standard', images: 'photos', theme }, status: 'queued', stage: 'plan', state: {} });
let shown = 0;
while (!['done', 'failed'].includes(deck.status)) {
  ({ deck } = await advance(deck.id));
  const log = deck.state?.log || [];
  for (; shown < log.length; shown += 1) console.log(`[${log[shown].agent}] ${log[shown].message}`);
  if (deck.status === 'error') console.log(`Retrying after: ${deck.error}`);
}
console.log(deck.status === 'done' ? `\nFile: ${deck.state.export.url}` : `\nStopped: ${deck.error}`);
await closeBrowser();
