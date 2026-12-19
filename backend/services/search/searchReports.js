// backend/services/search/searchReports.js
//
// Learning from misses (Wes, 2026-12-19): when someone finishes a search, the
// app reports what was typed, how many results each source found, and what
// kind of result (if any) they tapped. Folded by New York day and query into
// searchStats/{day}_{hash}, so the admin dashboard's Search tab lists the
// searches that found nothing or that nobody tapped. Never who searched:
// no user id is stored, test accounts aren't counted, and a search that
// ended on a person keeps no text (it is someone's name).
const crypto = require('crypto');
const { getFirestore, FieldValue } = require('../../config/firebase');
const { foldText } = require('../../utils/searchTokens');
const { localDateKey } = require('../../utils/localClock');

const COLLECTION = 'searchStats';
const SOURCES = ['own', 'network', 'catalog', 'apple', 'people'];
const TAP_KINDS = ['own', 'network', 'catalog', 'apple', 'person', 'none'];
const ZONE = 'America/New_York';

/** A report as the app sends it → the stored shape, or null to ignore it. Pure. */
function normalize(body = {}) {
  const query = foldText(String(body.query || '')).replace(/\s+/g, ' ').trim().slice(0, 60);
  if (query.length < 2) return null;
  const counts = {};
  for (const s of SOURCES) {
    const n = Number(body.counts && body.counts[s]);
    counts[s] = Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 500) : 0;
  }
  const tapped = TAP_KINDS.includes(body.tapped) ? body.tapped : 'none';
  const tappedName = tapped !== 'none' && tapped !== 'person' && typeof body.tappedName === 'string'
    ? body.tappedName.trim().slice(0, 80) : null;
  const places = counts.own + counts.network + counts.catalog + counts.apple;
  return { query: tapped === 'person' ? '(a person)' : query, counts, places, tapped, tappedName };
}

const docId = (day, query) => `${day}_${crypto.createHash('sha1').update(query).digest('hex').slice(0, 16)}`;

async function record(body, { user = {}, db = getFirestore(), now = new Date() } = {}) {
  const r = normalize(body);
  if (!r) return { recorded: false };
  if (require('../hiddenAccounts').isHiddenAccount(user)) return { recorded: false };
  const day = localDateKey(ZONE, now);
  const update = {
    day, query: r.query, lastAt: now.toISOString(),
    searches: FieldValue.increment(1),
    noPlaces: FieldValue.increment(r.places === 0 ? 1 : 0),
    nothingTapped: FieldValue.increment(r.tapped === 'none' ? 1 : 0),
    [`tapped.${r.tapped}`]: FieldValue.increment(1)
  };
  for (const s of SOURCES) update[`found.${s}`] = FieldValue.increment(r.counts[s]);
  if (r.tappedName) update.lastTappedName = r.tappedName;
  await db.collection(COLLECTION).doc(docId(day, r.query)).set(update, { merge: true });
  return { recorded: true };
}

/** Dashboard rows → the lists. Pure. */
function summarize(rows) {
  const byQuery = new Map();
  for (const row of rows) {
    const q = byQuery.get(row.query) || { query: row.query, searches: 0, noPlaces: 0, nothingTapped: 0, found: {}, tapped: {}, lastTappedName: null, lastAt: null };
    q.searches += row.searches || 0;
    q.noPlaces += row.noPlaces || 0;
    q.nothingTapped += row.nothingTapped || 0;
    for (const [k, v] of Object.entries(row.found || {})) q.found[k] = (q.found[k] || 0) + v;
    for (const [k, v] of Object.entries(row.tapped || {})) q.tapped[k] = (q.tapped[k] || 0) + v;
    if (!q.lastAt || String(row.lastAt) > q.lastAt) { q.lastAt = row.lastAt || null; q.lastTappedName = row.lastTappedName || q.lastTappedName; }
    byQuery.set(row.query, q);
  }
  const all = [...byQuery.values()].filter((q) => q.query !== '(a person)');
  const totals = rows.reduce((t, r) => ({ searches: t.searches + (r.searches || 0), noPlaces: t.noPlaces + (r.noPlaces || 0), nothingTapped: t.nothingTapped + (r.nothingTapped || 0) }), { searches: 0, noPlaces: 0, nothingTapped: 0 });
  const by = (key) => (a, b) => (b[key] - a[key]) || (b.searches - a.searches);
  return {
    totals,
    noResults: all.filter((q) => q.noPlaces > 0).sort(by('noPlaces')).slice(0, 50),
    notTapped: all.filter((q) => q.nothingTapped > 0 && q.noPlaces < q.searches).sort(by('nothingTapped')).slice(0, 50),
    // Found by Apple only: places our own catalog doesn't know yet
    appleOnly: all.filter((q) => (q.found.apple || 0) > 0 && !(q.found.own || q.found.network || q.found.catalog)).sort(by('searches')).slice(0, 50),
    top: all.sort(by('searches')).slice(0, 50)
  };
}

async function report({ days = 14, db = getFirestore(), now = new Date() } = {}) {
  const since = localDateKey(ZONE, new Date(now.getTime() - days * 86400000));
  const snap = await db.collection(COLLECTION).where('day', '>=', since).limit(5000).get();
  return { days, since, capped: snap.size === 5000, ...summarize(snap.docs.map((d) => d.data())) };
}

module.exports = { COLLECTION, normalize, record, report, summarize };
