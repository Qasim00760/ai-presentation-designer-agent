// The photo sources the image agent can search, in order of preference.
import * as pexels from './pexels.js';
import * as unsplash from './unsplash.js';

let testProvider = null;
export function setTestPhotoProvider(provider) {
  testProvider = provider;
}

export function photoProviders() {
  if (testProvider) return [testProvider];
  return [pexels, unsplash].filter((p) => p.ready());
}
