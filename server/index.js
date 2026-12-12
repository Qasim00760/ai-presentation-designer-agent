import app from './app.js';
import config from './lib/config.js';
import store from './lib/store.js';

app.listen(config.port, () => {
  console.log(`API running on http://localhost:${config.port} (storage: ${store.mode})`);
});
