// Pexels photo search: https://www.pexels.com/api/documentation/
import config from '../config.js';

export const name = 'Pexels';

export function ready() {
  return Boolean(config.images.pexelsKey);
}

/** orientation: landscape, portrait or square */
export async function search(query, { orientation = 'landscape', perPage = 12 } = {}) {
  const url = new URL('https://api.pexels.com/v1/search');
  url.searchParams.set('query', query);
  url.searchParams.set('orientation', orientation);
  url.searchParams.set('per_page', String(perPage));
  url.searchParams.set('size', 'large');
  const res = await fetch(url, { headers: { Authorization: config.images.pexelsKey } });
  if (!res.ok) throw new Error(`Pexels search failed (${res.status})`);
  const body = await res.json();
  return (body.photos || []).map((p) => ({
    id: `pexels-${p.id}`,
    source: 'Pexels',
    width: p.width,
    height: p.height,
    alt: p.alt || '',
    avgColor: p.avg_color,
    thumbUrl: p.src.medium,
    // "large2x" is about 1880 px wide; the original is used when a full slide photo needs more.
    downloadUrl: p.src.large2x,
    // Full slide photos need more pixels than large2x; Pexels resizes the original on request.
    originalUrl: `${p.src.original}?auto=compress&cs=tinysrgb&w=2600`,
    photographer: p.photographer,
    photographerUrl: p.photographer_url,
    pageUrl: p.url,
  }));
}

export async function download(candidate, { large = false } = {}) {
  const res = await fetch(large ? candidate.originalUrl : candidate.downloadUrl);
  if (!res.ok) throw new Error(`Pexels download failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}
