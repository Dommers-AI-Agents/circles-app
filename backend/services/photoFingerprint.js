// backend/services/photoFingerprint.js
//
// The SHA-1 of a photo's bytes, so the place photo library can tell "the same
// picture uploaded again under a new file name" from a new picture (Wes,
// 2026-12-07: Charlotte Beer Garden showed one photo three times — a save
// re-uploaded pictures already in the library, and the library only compared
// file addresses).
//
// Only our own storage is fetched (never an arbitrary URL from a request).
// A failed or slow download returns null: the caller then falls back to the
// URL check, so a fingerprint can only prevent a duplicate, never block a save.

const crypto = require('crypto');

const ALLOWED_HOSTS = new Set(['firebasestorage.googleapis.com', 'storage.googleapis.com']);
const TIMEOUT_MS = 6000;
const MAX_BYTES = 25 * 1024 * 1024;
const CACHE_LIMIT = 2000;
const cache = new Map(); // url → sha1 (a stored file's bytes never change)

const isOurStorage = (url) => {
  try { return ALLOWED_HOSTS.has(new URL(url).hostname); } catch { return false; }
};

async function fingerprint(url, { fetchImpl = fetch } = {}) {
  if (typeof url !== 'string' || !isOurStorage(url)) return null;
  if (cache.has(url)) return cache.get(url);
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > MAX_BYTES) return null;
    const sha1 = crypto.createHash('sha1').update(buf).digest('hex');
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
    cache.set(url, sha1);
    return sha1;
  } catch {
    return null;
  }
}

/** Fingerprints for many URLs, a few at a time. Returns Map url → sha1 (misses left out). */
async function fingerprints(urls, { fetchImpl = fetch, concurrency = 4 } = {}) {
  const list = [...new Set(urls.filter(Boolean))];
  const out = new Map();
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const url = list[next++];
      const sha1 = await fingerprint(url, { fetchImpl });
      if (sha1) out.set(url, sha1);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
  return out;
}

module.exports = { fingerprint, fingerprints, isOurStorage, _cache: cache };
