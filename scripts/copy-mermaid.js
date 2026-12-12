// Copies the Mermaid browser bundle next to the server code, so the diagram renderer can load it
// without the serverless bundle having to include the whole mermaid package.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const target = path.resolve('server/assets/vendor/mermaid.min.js');
try {
  const source = require.resolve('mermaid/dist/mermaid.min.js');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
  console.log('Copied mermaid.min.js to server/assets/vendor');
} catch (err) {
  console.warn(`Could not copy mermaid.min.js: ${err.message}`);
}
