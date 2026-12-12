// Unsplash photo search: https://unsplash.com/documentation
import config from '../config.js';

export const name = 'Unsplash';

export function ready() {
  return Boolean(config.images.unsplashKey);
}

const headers = () => ({ Authorization: `Client-ID ${config.images.unsplashKey}`, 'Accept-Version': 'v1' });

export async function search(query, { orientation = 'landscape', perPage = 12 } = {}) {
  const url = new URL('https://api.unsplash.com/search/photos');
  url.searchParams.set('query', query);
  url.searchParams.set('orientation', orientation === 'square' ? 'squarish' : orientation);
  url.searchParams.set('per_page', String(perPage));
  url.searchParams.set('content_filter', 'high');
  const res = await fetch(url, { headers: headers() });
  if (!res.ok) throw new Error(`Unsplash search failed (${res.status})`);
  const body = await res.json();
  return (body.results || []).map((p) => ({
    id: `unsplash-${p.id}`,
    source: 'Unsplash',
    width: p.width,
    height: p.height,
    alt: p.alt_description || p.description || '',
    avgColor: p.color,
    thumbUrl: p.urls.small,
    downloadUrl: `${p.urls.raw}&w=2000&q=85&fm=jpg`,
    originalUrl: `${p.urls.raw}&w=2800&q=85&fm=jpg`,
    downloadLocation: p.links.download_location,
    photographer: p.user?.name,
    photographerUrl: p.user?.links?.html,
    pageUrl: p.links.html,
  }));
}

export async function download(candidate, { large = false } = {}) {
  // Unsplash asks apps to report a download when a photo is used.
  if (candidate.downloadLocation) fetch(candidate.downloadLocation, { headers: headers() }).catch(() => {});
  const res = await fetch(large ? candidate.originalUrl : candidate.downloadUrl);
  if (!res.ok) throw new Error(`Unsplash download failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}
