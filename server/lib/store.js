// Data and file storage. Uses Supabase (Postgres + Storage) when it is configured,
// otherwise plain files in .data/ so the app runs on a laptop before any keys exist.
import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import config from './config.js';

const useSupabase = Boolean(config.supabase.url && config.supabase.secretKey);
const DATA_DIR = path.resolve(process.env.DATA_DIR || '.data');

let supabase = null;
if (useSupabase) {
  supabase = createClient(config.supabase.url, config.supabase.secretKey, { auth: { persistSession: false } });
}

const now = () => new Date().toISOString();

// ---------- Supabase ----------

const supa = {
  async createDeck(row) {
    const { data, error } = await supabase.from('decks').insert(row).select('*').single();
    if (error) throw new Error(`decks: ${error.message}`);
    return data;
  },
  async getDeck(id) {
    const { data, error } = await supabase.from('decks').select('*').eq('id', id).maybeSingle();
    if (error) throw new Error(`decks: ${error.message}`);
    return data;
  },
  async updateDeck(id, patch) {
    const { data, error } = await supabase
      .from('decks')
      .update({ ...patch, updated_at: now() })
      .eq('id', id)
      .select('*')
      .maybeSingle();
    if (error) throw new Error(`decks: ${error.message}`);
    return data;
  },
  async listDecks({ clientId, featured, limit = 50 }) {
    let q = supabase
      .from('decks')
      .select('id, title, status, stage, options, created_at, updated_at, featured, summary')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (featured) q = q.eq('featured', true);
    else q = q.eq('client_id', clientId);
    const { data, error } = await q;
    if (error) throw new Error(`decks: ${error.message}`);
    return data;
  },
  async countDecks({ ipHash, since }) {
    let q = supabase.from('decks').select('id', { count: 'exact', head: true }).gte('created_at', since);
    if (ipHash) q = q.eq('ip_hash', ipHash);
    const { count, error } = await q;
    if (error) throw new Error(`decks: ${error.message}`);
    return count || 0;
  },
  // Only one request at a time may move a deck forward. Returns true when this request got the lease.
  async claimDeck(id, ms) {
    const until = new Date(Date.now() + ms).toISOString();
    const { data, error } = await supabase
      .from('decks')
      .update({ lease_until: until })
      .eq('id', id)
      .or(`lease_until.is.null,lease_until.lt.${now()}`)
      .select('id');
    if (error) throw new Error(`decks: ${error.message}`);
    return data.length > 0;
  },
  async releaseDeck(id) {
    await supabase.from('decks').update({ lease_until: null }).eq('id', id);
  },
  async addVersion(deckId, version, stage, spec) {
    const { error } = await supabase.from('deck_versions').insert({ deck_id: deckId, version, stage, spec });
    if (error) throw new Error(`deck_versions: ${error.message}`);
  },
  async listVersions(deckId) {
    const { data, error } = await supabase
      .from('deck_versions')
      .select('version, stage, created_at')
      .eq('deck_id', deckId)
      .order('version', { ascending: true });
    if (error) throw new Error(`deck_versions: ${error.message}`);
    return data;
  },
  async getVersion(deckId, version) {
    const { data, error } = await supabase
      .from('deck_versions')
      .select('*')
      .eq('deck_id', deckId)
      .eq('version', version)
      .maybeSingle();
    if (error) throw new Error(`deck_versions: ${error.message}`);
    return data;
  },
  async putFile(key, buffer, contentType) {
    const { error } = await supabase.storage
      .from(config.supabase.bucket)
      .upload(key, buffer, { contentType, upsert: true, cacheControl: '31536000' });
    if (error) throw new Error(`storage: ${error.message}`);
    return supa.fileUrl(key);
  },
  async getFile(key) {
    const { data, error } = await supabase.storage.from(config.supabase.bucket).download(key);
    if (error) throw new Error(`storage: ${error.message}`);
    return Buffer.from(await data.arrayBuffer());
  },
  fileUrl(key) {
    return supabase.storage.from(config.supabase.bucket).getPublicUrl(key).data.publicUrl;
  },
};

// ---------- Local files ----------

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}
const deckFile = (id) => path.join(DATA_DIR, 'decks', `${id}.json`);
const versionFile = (id, v) => path.join(DATA_DIR, 'versions', id, `${v}.json`);
const leases = new Map();

const local = {
  async createDeck(row) {
    const deck = { id: crypto.randomUUID(), created_at: now(), updated_at: now(), featured: false, ...row };
    writeJson(deckFile(deck.id), deck);
    return deck;
  },
  async getDeck(id) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    return readJson(deckFile(id), null);
  },
  async updateDeck(id, patch) {
    const deck = await local.getDeck(id);
    if (!deck) return null;
    const next = { ...deck, ...patch, updated_at: now() };
    writeJson(deckFile(id), next);
    return next;
  },
  async listDecks({ clientId, featured, limit = 50 }) {
    const dir = path.join(DATA_DIR, 'decks');
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .map((f) => readJson(path.join(dir, f), null))
      .filter(Boolean)
      .filter((d) => (featured ? d.featured : d.client_id === clientId))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit)
      .map(({ state, material, prompt, ...rest }) => rest);
  },
  async countDecks({ ipHash, since }) {
    const dir = path.join(DATA_DIR, 'decks');
    if (!fs.existsSync(dir)) return 0;
    return fs
      .readdirSync(dir)
      .map((f) => readJson(path.join(dir, f), null))
      .filter((d) => d && d.created_at >= since && (!ipHash || d.ip_hash === ipHash)).length;
  },
  async claimDeck(id, ms) {
    const until = leases.get(id) || 0;
    if (until > Date.now()) return false;
    leases.set(id, Date.now() + ms);
    return true;
  },
  async releaseDeck(id) {
    leases.delete(id);
  },
  async addVersion(deckId, version, stage, spec) {
    writeJson(versionFile(deckId, version), { deck_id: deckId, version, stage, spec, created_at: now() });
  },
  async listVersions(deckId) {
    const dir = path.join(DATA_DIR, 'versions', deckId);
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .map((f) => readJson(path.join(dir, f), null))
      .filter(Boolean)
      .map(({ version, stage, created_at }) => ({ version, stage, created_at }))
      .sort((a, b) => a.version - b.version);
  },
  async getVersion(deckId, version) {
    return readJson(versionFile(deckId, version), null);
  },
  async putFile(key, buffer) {
    const file = path.join(DATA_DIR, 'files', key);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buffer);
    return local.fileUrl(key);
  },
  async getFile(key) {
    return fs.readFileSync(path.join(DATA_DIR, 'files', key));
  },
  fileUrl(key) {
    return `/files/${key}`;
  },
};

const store = useSupabase ? supa : local;
store.mode = useSupabase ? 'supabase' : 'local files';
store.dataDir = DATA_DIR;
export default store;
