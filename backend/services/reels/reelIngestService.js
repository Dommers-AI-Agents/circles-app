// backend/services/reels/reelIngestService.js — the nightly Reels for You
// import (2026-12-15). Runs tonight's planned YouTube searches, keeps the new
// clips that can be reels, has Claude tag them, links any real place a local
// clip names to our venue, writes them to `reelClips`, then rebuilds the
// served catalog. About 40 searches = ~4,000 of YouTube's free 10,000 daily
// units. ?dryRun reports what it would add and writes nothing.
const { locateCity } = require('./reelCityLocator');
const geofire = require('geofire-common');
const { getFirestore } = require('../../config/firebase');
const { GLOBAL_COLLECTIONS } = require('../../models/GlobalPlace');
const { words: searchWords } = require('../../utils/searchTokens');
const { namesLikelySameVenue } = require('../venueNameMatch');
const { makeYouTubeClient, QuotaLedger } = require('./youtubeDataApi');
const { eligibility, clipFields, unescapeHtml } = require('./reelClipParser');
const { planSearches, publishedAfterFor, orderFor } = require('./reelIngestPlan');
const { tagClips } = require('./reelTagger');
const { rebuildCatalog } = require('./reelCatalog');

const CLIPS = 'reelClips';
const { PRIORITY_METROS, MAX_METROS } = require('../../config/reelMetros');
const { recentRequests } = require('./reelCityRequests');

/**
 * Tonight's cities, in order: the launch list (config/reelMetros, Charlotte
 * first, each with its own centre), then the cities people opened the reels
 * in lately (reelCityRequests), then the ones our people's places cluster in,
 * busiest first, each with a centre averaged from its venues.
 */
async function topMetros(db, { max = MAX_METROS, now = new Date() } = {}) {
  const metros = PRIORITY_METROS.map((m) => ({ ...m }));
  const have = new Set(metros.map((m) => m.cityKey));
  const add = (m) => { if (metros.length < max && !have.has(m.cityKey)) { have.add(m.cityKey); metros.push(m); } };
  try {
    (await recentRequests(db, { now })).forEach(add);
  } catch (error) {
    console.warn(`⚠️ [reels] city requests unread: ${error.message}`);
  }
  if (metros.length >= max) return metros;

  const totals = new Map();
  const names = new Map();
  const snap = await db.collection('circleLocationSummaries').get();
  snap.forEach((doc) => {
    const d = doc.data();
    for (const [key, n] of Object.entries(d.cityCounts || {})) totals.set(key, (totals.get(key) || 0) + (n || 0));
    for (const [key, meta] of Object.entries(d.cityMeta || {})) if (meta && meta.city) names.set(key, meta.city);
  });
  const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([cityKey]) => cityKey).filter((k) => !have.has(k));
  for (const cityKey of ranked) {
    if (metros.length >= max) break;
    const places = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).where('cityKey', '==', cityKey).limit(40).get();
    const points = places.docs.map((d) => d.data().location && d.data().location.coordinates).filter((c) => Array.isArray(c) && c.length === 2);
    if (!points.length) continue;
    const lng = points.reduce((s, c) => s + c[0], 0) / points.length;
    const lat = points.reduce((s, c) => s + c[1], 0) / points.length;
    const city = names.get(cityKey) || cityKey.split('|')[0].replace(/\b\w/g, (c) => c.toUpperCase());
    add({ cityKey, city, stateCode: cityKey.split('|')[1] || null, lat, lng });
  }
  return metros;
}

/** A named place in a city → our venue there, by name (no coordinates to go on). */
async function matchVenueInCity(db, name, cityKey) {
  const tokens = searchWords(name).filter((t) => t.length >= 3).sort((a, b) => b.length - a.length);
  if (!tokens.length || !cityKey) return null;
  const snap = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES)
    .where('searchTokens', 'array-contains', tokens[0].slice(0, 20)).limit(25).get();
  const hit = snap.docs.find((d) => {
    const v = d.data();
    return !v.deletedAt && v.cityKey === cityKey && namesLikelySameVenue(name, v.name || '');
  });
  if (!hit) return null;
  const v = hit.data();
  const c = v.location && v.location.coordinates;
  return Array.isArray(c) && c.length === 2
    ? { globalPlaceId: hit.id, placeName: v.name, lat: c[1], lng: c[0], category: v.category || null }
    : null;
}

const dayNumber = (now) => Math.floor(now.getTime() / 86400000);

/**
 * Claude's "this video is about <City, ST>" names the searched city. A search
 * for "coffee shop Charlotte NC" also finds Charlotte de Witte and a dessert
 * called a charlotte (2026-12-15 dry run), so the search alone never makes a
 * clip local. Pure.
 */
function aboutMetro(aboutCity, metro) {
  if (!aboutCity || !metro) return false;
  const [city, state] = String(aboutCity).toLowerCase().split(',').map((s) => s.trim());
  if (city !== String(metro.city).toLowerCase()) return false;
  return !state || !metro.stateCode || state === String(metro.stateCode).toLowerCase();
}

async function ingest({ dryRun = false, maxSearches = 60, now = new Date(), db = getFirestore(), youtube = null, tagger = tagClips,
  searchUntilMs = Infinity, tagUntilMs = Infinity, clock = Date.now } = {}) {
  const yt = youtube || makeYouTubeClient({ ledger: new QuotaLedger(maxSearches * 100 + 200) });
  const metros = await topMetros(db, { now });
  const searches = planSearches({ metros, day: dayNumber(now), maxSearches });
  const report = { dryRun, metros: metros.map((m) => m.city), searches: 0, found: 0, alreadyHad: 0, eligible: 0,
    skipped: {}, added: 0, placesLinked: 0, quotaUsed: 0, taggingCents: 0, sample: [] };

  // 1. Search: first search to find a clip wins (its interest + city)
  const firstSeen = new Map();
  for (const search of searches) {
    // Out of time for searching: keep what was found, so tagging and writing
    // still fit in the job's 10 minutes; tomorrow's plan picks up the rest
    if (clock() >= searchUntilMs) { report.stoppedSearchingEarly = true; break; }
    let ids;
    try {
      ids = await yt.searchVideoIds(search.query, { order: orderFor(dayNumber(now)), publishedAfter: publishedAfterFor(search, now) });
    } catch (error) {
      if (error.code === 'youtube_quota') break;
      console.warn(`⚠️ [reels] search "${search.query}" failed: ${error.message}`);
      continue;
    }
    report.searches++;
    ids.forEach((id) => { if (!firstSeen.has(id)) firstSeen.set(id, search); });
  }
  report.found = firstSeen.size;

  // 2. Drop clips we already have
  const ids = [...firstSeen.keys()];
  const existing = new Set();
  for (let i = 0; i < ids.length; i += 300) {
    const docs = await db.getAll(...ids.slice(i, i + 300).map((id) => db.collection(CLIPS).doc(id)));
    docs.forEach((d) => { if (d.exists) existing.add(d.id); });
  }
  report.alreadyHad = existing.size;
  const fresh = ids.filter((id) => !existing.has(id));

  // 3. Details + eligibility
  const videos = fresh.length ? await yt.listVideos(fresh) : [];
  const clips = [];
  for (const video of videos) {
    const verdict = eligibility(video);
    if (!verdict.ok) { report.skipped[verdict.reason] = (report.skipped[verdict.reason] || 0) + 1; continue; }
    const fields = clipFields(video, verdict.seconds);
    fields.title = unescapeHtml(fields.title);
    clips.push({ ...fields, search: firstSeen.get(video.id) });
  }
  report.eligible = clips.length;

  // 4. Claude tags them (falls back to the searched interest)
  const tags = await tagger(clips, { untilMs: tagUntilMs, clock });
  report.taggingCents = tags.costCents || 0;
  // Tagging ran out of time (many new clips on a night with many cities):
  // write the tagged ones; the others aren't saved, so a later night finds
  // and tags them. Nothing is half-tagged and the job always answers in time.
  if (tags.stoppedEarly) {
    const tagged = clips.filter((c) => tags.byId.has(c.videoId));
    report.leftForLater = clips.length - tagged.length;
    clips.length = 0;
    clips.push(...tagged);
  }

  // 5. Build the docs; a local clip that names one of our venues gets its place
  const nowIso = now.toISOString();
  const metroByKey = new Map(metros.map((m) => [m.cityKey, m]));
  const cityCache = new Map();
  const docs = [];
  for (const clip of clips) {
    const tag = tags.byId.get(clip.videoId);
    if (tag && tag.english === false) { report.skipped.not_english = (report.skipped.not_english || 0) + 1; continue; }
    const searched = clip.search.metro ? metroByKey.get(clip.search.metro) : null;
    let place = null;
    if (searched && tag && tag.places.length) {
      for (const p of tag.places) {
        place = await matchVenueInCity(db, p.name, searched.cityKey);
        if (place) break;
      }
    }
    if (place) report.placesLinked++;
    // Local only when Claude says it's about that city, or it names our venue there
    const metro = searched && (place || aboutMetro(tag && tag.aboutCity, searched)) ? searched : null;
    // About another city we have venues in (a Phoenix search that found a
    // Tempe clip): it sits there. A named place we can't put on the map stays
    // without a position and the feed treats it as far away (reelCityLocator).
    const city = !place && !metro && tag && tag.aboutCity ? await locateCity(db, tag.aboutCity, cityCache) : null;
    let interests = tag && tag.interests.length ? [...tag.interests] : [clip.search.interestId];
    if ((metro || city) && !interests.includes('local')) interests.push('local');
    if (!metro && !city) interests = interests.filter((i) => i !== 'local');
    if (!interests.length) interests = [clip.search.interestId === 'local' ? 'food' : clip.search.interestId];
    const lat = place ? place.lat : metro ? metro.lat : city ? city.lat : null;
    const lng = place ? place.lng : metro ? metro.lng : city ? city.lng : null;
    const { search, ...rest } = clip;
    docs.push({
      ...rest,
      interests,
      familySafe: tag ? tag.familySafe : false,
      placeMentions: tag ? tag.places : [],
      aboutCity: tag ? tag.aboutCity : null,
      tagSource: tag ? 'claude' : 'search',
      globalPlaceId: place ? place.globalPlaceId : null,
      placeName: place ? place.placeName : null,
      metro: metro ? metro.cityKey : city ? city.cityKey : null,
      location: lat !== null ? { lat, lng } : null,
      geohash: lat !== null ? geofire.geohashForLocation([lat, lng], 7) : null,
      locationKind: place ? 'venue' : (metro || city) ? 'city' : null,
      foundBy: { query: search.query, interestId: search.interestId },
      quality: clip.youtubeQuality,
      stats: { impressions: 0, watchMs: 0, completes: 0, skips: 0, likes: 0, hides: 0, reports: 0, unplayable: 0 },
      status: 'active',
      createdAt: nowIso,
      lastCheckedAt: nowIso
    });
  }

  // 6. Write (create: a clip another run added in the meantime is left alone)
  if (!dryRun) {
    for (const doc of docs) {
      try {
        await db.collection(CLIPS).doc(doc.videoId).create(doc);
        report.added++;
      } catch (error) {
        if (!/already exists/i.test(error.message)) throw error;
      }
    }
    report.catalog = await rebuildCatalog({ db, now });
  } else {
    report.added = docs.length;
  }
  report.quotaUsed = yt.ledger.used;
  report.sample = docs.slice(0, 15).map((d) => `${d.title.slice(0, 60)} [${d.interests.join(',')}]${d.placeName ? ` @ ${d.placeName}` : d.metro ? ` (${d.metro})` : ''}${d.familySafe ? '' : ' ⚠︎'}`);
  return report;
}

module.exports = { ingest, topMetros, matchVenueInCity, aboutMetro, CLIPS };
