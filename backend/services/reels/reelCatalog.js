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

// Keeping the reels current (Wes, 2026-12-17: "make sure nothing goes stale
// or outdated"). A clip leaves the served catalog when it gets old: a general
// clip a year after YouTube published it, a clip about a place after three
// (fewer of those exist, and a cafe tour ages slower than a trend). Clips our
// viewers keep failing to play leave at once instead of waiting for Sunday's
// recheck. Leaving the catalog is not deleting: the clip stays in `reelClips`,
// so a reel someone hearted still plays from Liked reels.
const GENERAL_MAX_AGE_DAYS = 365;
const LOCAL_MAX_AGE_DAYS = 1095;
const UNPLAYABLE_LIMIT = 5;
const DAY_MS = 86400000;

const ageDays = (iso, now) => (iso ? (now.getTime() - new Date(iso).getTime()) / DAY_MS : null);

/** Why a clip is out of the catalog ('age' | 'unplayable'), or null. Pure. */
function retireReason(d, now) {
  if (d.stats && d.stats.unplayable >= UNPLAYABLE_LIMIT) return 'unplayable';
  const age = ageDays(d.publishedAt, now);
  if (age !== null && age > (d.location ? LOCAL_MAX_AGE_DAYS : GENERAL_MAX_AGE_DAYS)) return 'age';
  return null;
}

/** How current the served clips are (kept on the catalog's meta doc). Pure. */
function catalogHealth(served, retired, now) {
  const ages = served.map((d) => ageDays(d.publishedAt, now)).filter((a) => a !== null).sort((a, b) => a - b);
  const added = served.map((d) => d.createdAt).filter(Boolean).sort();
  return {
    count: served.length,
    retiredForAge: retired.age || 0,
    heldUnplayable: retired.unplayable || 0,
    medianAgeDays: ages.length ? Math.round(ages[Math.floor(ages.length / 2)]) : null,
    addedLast7Days: served.filter((d) => { const a = ageDays(d.createdAt, now); return a !== null && a <= 7; }).length,
    newestAddedAt: added.length ? added[added.length - 1] : null
  };
}

/** What deserves a look, in plain words ([] = all fine). Pure. */
function healthWarnings(health) {
  const out = [];
  if (health.count < 300) out.push(`Only ${health.count} clips are being served.`);
  if (health.addedLast7Days === 0) out.push('No new clips were added in the last 7 days: the nightly import may be failing or out of quota.');
  if (health.medianAgeDays !== null && health.medianAgeDays > 240) out.push(`Half the clips are more than ${health.medianAgeDays} days old.`);
  return out;
}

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
  const retired = {};
  const served = live.filter((d) => {
    const reason = retireReason(d.data(), now);
    if (reason) retired[reason] = (retired[reason] || 0) + 1;
    return !reason;
  });
  const health = catalogHealth(served.map((d) => d.data()), retired, now);
  const entries = selectForCatalog(served.map((d) => catalogEntry(d.id, d.data())));
  const chunks = [];
  for (let i = 0; i < entries.length; i += CHUNK) chunks.push(entries.slice(i, i + CHUNK));
  const batch = db.batch();
  chunks.forEach((clips, n) => batch.set(db.collection(CATALOG).doc(`chunk-${String(n).padStart(3, '0')}`), { clips }));
  batch.set(db.collection(CATALOG).doc('meta'), { chunks: chunks.length, count: entries.length, builtAt: now.toISOString(), health });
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
  return { clips: entries.length, chunks: chunks.length, health };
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

module.exports = { rebuildCatalog, loadCatalog, catalogEntry, selectForCatalog, resetCatalogCache, CATALOG,
  retireReason, catalogHealth, healthWarnings, GENERAL_MAX_AGE_DAYS, LOCAL_MAX_AGE_DAYS, UNPLAYABLE_LIMIT };
