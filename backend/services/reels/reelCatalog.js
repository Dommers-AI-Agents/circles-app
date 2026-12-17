// backend/services/reels/reelCatalog.js — the served pool of Reels for You
// clips (2026-12-15). The feed never scans `reelClips`: it reads a few
// compact catalog docs (≤2,000 clips each, cached in memory per instance) and
// ranks from those. Rebuilt after every import and recheck.
const { getFirestore } = require('../../config/firebase');

const { isElsewhere } = require('./reelCityLocator');

const CATALOG = 'reelCatalog';
const CHUNK = 2000;
const MAX_CLIPS = 8000;
const CACHE_MS = 10 * 60 * 1000;

/** The compact form the feed ranks from (short keys keep a chunk well under 1 MB). Pure. */
function catalogEntry(id, d) {
  return {
    id,
    t: d.title,
    ch: d.channelTitle,
    ci: d.channelId,
    s: d.durationSec,
    i: d.interests || [],
    f: d.familySafe === true,
    q: d.quality || 0,
    p: d.publishedAt || null,
    ...(d.location ? { la: d.location.lat, lo: d.location.lng } : {}),
    // Names a place we couldn't put on the map: far away, not "anywhere"
    ...(isElsewhere(d) ? { e: 1 } : {}),
    ...(d.globalPlaceId ? { g: d.globalPlaceId, gn: d.placeName } : {})
  };
}

/** Best clips first (quality, then newest), capped. Pure. */
function selectForCatalog(entries, max = MAX_CLIPS) {
  return [...entries].sort((a, b) => (b.q - a.q) || String(b.p || '').localeCompare(String(a.p || ''))).slice(0, max);
}

async function rebuildCatalog({ db = getFirestore(), now = new Date() } = {}) {
  const snap = await db.collection('reelClips').where('status', '==', 'active').get();
  // A clip reports hid for review (moderationService 'reel') stays out
  const live = snap.docs.filter((d) => !['under_review', 'removed'].includes(d.data().moderationStatus));
  const entries = selectForCatalog(live.map((d) => catalogEntry(d.id, d.data())));
  const chunks = [];
  for (let i = 0; i < entries.length; i += CHUNK) chunks.push(entries.slice(i, i + CHUNK));
  const batch = db.batch();
  chunks.forEach((clips, n) => batch.set(db.collection(CATALOG).doc(`chunk-${String(n).padStart(3, '0')}`), { clips }));
  batch.set(db.collection(CATALOG).doc('meta'), { chunks: chunks.length, count: entries.length, builtAt: now.toISOString() });
  await batch.commit();
  // Chunks past the new count would be stale
  const old = await db.collection(CATALOG).get();
  const stale = old.docs.filter((d) => d.id.startsWith('chunk-') && Number(d.id.slice(6)) >= chunks.length);
  if (stale.length) {
    const del = db.batch();
    stale.forEach((d) => del.delete(d.ref));
    await del.commit();
  }
  cache = null;
  return { clips: entries.length, chunks: chunks.length };
}

let cache = null;

/** All catalog clips, cached per instance for 10 minutes. */
async function loadCatalog({ db = getFirestore(), nowMs = Date.now() } = {}) {
  if (cache && nowMs - cache.at < CACHE_MS) return cache.clips;
  const meta = await db.collection(CATALOG).doc('meta').get();
  const count = meta.exists ? meta.data().chunks || 0 : 0;
  const refs = Array.from({ length: count }, (_, n) => db.collection(CATALOG).doc(`chunk-${String(n).padStart(3, '0')}`));
  const docs = refs.length ? await db.getAll(...refs) : [];
  const clips = docs.flatMap((d) => (d.exists ? d.data().clips || [] : []));
  cache = { at: nowMs, clips };
  return clips;
}

const resetCatalogCache = () => { cache = null; };

module.exports = { rebuildCatalog, loadCatalog, catalogEntry, selectForCatalog, resetCatalogCache, CATALOG };
