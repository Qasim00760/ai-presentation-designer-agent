// Small wrapper around fetch for the app's API.
async function request(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const api = {
  get: (url) => request('GET', url),
  post: (url, body) => request('POST', url, body || {}),
};

/** A random id kept in this browser, so "My presentations" lists the decks made here. */
export function clientId() {
  let id = localStorage.getItem('deck-client-id');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('deck-client-id', id);
  }
  return id;
}
