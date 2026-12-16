// backend/services/reels/reelVenueLinker.js — gives Reels for You clips their
// place (Wes, 2026-12-15: "why doesn't this video of the place topsail
// steamer show up as a button to save the place?"). The tagger names the
// business a local clip is about; until now a clip was linked only when that
// business was already a FavCircles venue, so 12 of 632 clips had a place.
//
// For a named place in the clip's city:
//   1. one of our venues already, by name (with "One Sixty" = "160",
//      "&" = "and", "The …" dropped) → linked, no lookups;
//   2. else OpenStreetMap search (Photon, free) near the city finds where it
//      is, and Google confirms it's a real listing by that name (one lookup,
//      the same one any new venue gets) → the venue is made through
//      venueLookupService and linked. A place Google can't confirm is left
//      unlinked: a clip never invents a venue.
// Each clip is tried at most once every RETRY_DAYS. Nightly after the import,
// plus a one-time pass over the clips already in the catalog.
const geofire = require('geofire-common');
const { getFirestore } = require('../../config/firebase');
const { GLOBAL_COLLECTIONS } = require('../../models/GlobalPlace');
const { words: searchWords } = require('../../utils/searchTokens');
const { namesLikelySameVenue, distinctiveWords } = require('../venueNameMatch');

const CLIPS = 'reelClips';
const RETRY_DAYS = 30;
const MAX_KM_FROM_CITY = 45;
const PHOTON_GAP_MS = 1100;

const ONES = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TEENS = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** Spelled numbers as digits: "One Sixty" → "160", "twenty one" → "21". Pure. */
function digitsForNumberWords(name) {
  const words = String(name || '').split(/\s+/);
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i].toLowerCase().replace(/[^a-z]/g, '');
    const next = (words[i + 1] || '').toLowerCase().replace(/[^a-z]/g, '');
    if (ONES[w] && (TENS[next] || TEENS[next])) { out.push(`${ONES[w]}${TENS[next] || TEENS[next]}`); i++; continue; }
    if (TENS[w] && ONES[next]) { out.push(String(TENS[w] + ONES[next])); i++; continue; }
    if (TENS[w] || TEENS[w]) { out.push(String(TENS[w] || TEENS[w])); continue; }
    out.push(words[i]);
  }
  return out.join(' ');
}

/** The spellings worth searching for one named place, most literal first. Pure. */
function nameVariants(name) {
  const base = String(name || '').replace(/\s+/g, ' ').trim();
  if (!base) return [];
  const variants = [];
  for (const spelled of [base, digitsForNumberWords(base)]) {
    for (const joined of [spelled, spelled.replace(/\s*&\s*/g, ' and '), spelled.replace(/\s+and\s+/gi, ' & ')]) {
      variants.push(joined, joined.replace(/^the\s+/i, ''));
    }
  }
  return [...new Set(variants.map((v) => v.replace(/\s+/g, ' ').trim()).filter(Boolean))];
}

/**
 * Whether a venue's name is the named place, in any of its spellings: the
 * same name, or every distinctive word of the named place inside the venue's
 * name ("Haraz Coffee" is "Haraz Coffee House", "SoZo Coffeehouse" is "SoZo
 * Coffee House"; "Charlotte Foodie Festival" is not "Food Lion Taste of
 * Charlotte Festival"). Pure.
 */
function sameName(named, venueName) {
  const plain = (s) => searchWords(s).join(' ');
  const squashed = (s) => searchWords(s).join('');
  const venue = plain(venueName);
  const venueSquashed = squashed(venueName);
  return nameVariants(named).some((v) => {
    if (plain(v) === venue) return true;
    const words = [...distinctiveWords(v)];
    const all = words.length ? words : searchWords(v);
    return all.length > 0 && all.every((w) => venueSquashed.includes(w)) && namesLikelyOrContained(v, venueName);
  });
}

/** The looser venue rule, or one name inside the other. Pure. */
const namesLikelyOrContained = (a, b) => {
  const sa = searchWords(a).join('');
  const sb = searchWords(b).join('');
  return namesLikelySameVenue(a, b) || sb.includes(sa) || sa.includes(sb);
};

const kmBetween = (a, b) => geofire.distanceBetween([a.lat, a.lng], [b.lat, b.lng]);

function deps(overrides = {}) {
  return {
    db: overrides.db || getFirestore(),
    searchVenues: overrides.searchVenues || require('../webVenueSearch').searchVenues,
    enrichSaveFromGoogle: overrides.enrichSaveFromGoogle || require('../googleEnrichment').enrichSaveFromGoogle,
    findListingInCity: overrides.findListingInCity || require('../googleEnrichment').findListingInCity,
    lookupVenue: overrides.lookupVenue || require('../venueLookupService').lookupVenue,
    sleep: overrides.sleep || ((ms) => new Promise((r) => setTimeout(r, ms))),
    now: overrides.now || (() => new Date())
  };
}

/** Our venue in this city by name (no lookups). */
async function findOurVenue(d, named, cityKey) {
  for (const variant of nameVariants(named)) {
    const tokens = searchWords(variant).filter((t) => t.length >= 3).sort((a, b) => b.length - a.length);
    if (!tokens.length) continue;
    const snap = await d.db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES)
      .where('searchTokens', 'array-contains', tokens[0].slice(0, 20)).limit(25).get();
    const hit = snap.docs.find((doc) => {
      const v = doc.data();
      return !v.deletedAt && !v.mergedInto && v.cityKey === cityKey && sameName(named, v.name || '');
    });
    if (hit) return asLink(hit.id, hit.data());
  }
  return null;
}

function asLink(id, v) {
  const c = v.location && v.location.coordinates;
  return Array.isArray(c) && c.length === 2
    ? { globalPlaceId: id, placeName: v.name, lat: c[1], lng: c[0] }
    : null;
}

/** "charlotte|NC" → "Charlotte, NC". Pure. */
const cityLabel = (cityKey) => {
  const [city, state] = String(cityKey || '').split('|');
  return [city.replace(/\b\w/g, (c) => c.toUpperCase()), state].filter(Boolean).join(', ');
};

/** Find it on the map near the city, have Google confirm it, make the venue. */
async function findOnTheMap(d, named, center, cityKey) {
  let candidates = [];
  for (const variant of nameVariants(named).slice(0, 3)) {
    try {
      candidates = await d.searchVenues({ q: variant, lat: center.lat, lng: center.lng });
    } catch (error) {
      candidates = [];
    }
    await d.sleep(PHOTON_GAP_MS); // Photon's fair use: about one call a second
    candidates = candidates.filter((v) => {
      const [lng, lat] = v.location.coordinates;
      return sameName(named, v.name) && kmBetween({ lat, lng }, center) <= MAX_KM_FROM_CITY;
    });
    if (candidates.length) break;
  }
  let best = candidates[0];
  if (!best) {
    // OpenStreetMap doesn't have it (newer places often aren't): Google's
    // listing by that name in the city, or nothing
    const listing = await d.findListingInCity(named, center, { cityName: cityLabel(cityKey) });
    if (!listing || !sameName(named, listing.name)) return null;
    best = { name: listing.name, address: listing.address, category: 'other', googlePlaceId: listing.googlePlaceId,
      location: { type: 'Point', coordinates: [listing.lng, listing.lat] } };
  }

  const placeData = { name: best.name, address: best.address, location: best.location, photos: [] };
  await d.enrichSaveFromGoogle(placeData, { mustMatchName: true });
  if (!placeData.googlePlaceId) placeData.googlePlaceId = best.googlePlaceId || null;
  if (!placeData.googlePlaceId) return null; // Google doesn't know it: not a venue we make
  const { globalPlaceId } = await d.lookupVenue({
    name: placeData.name, address: placeData.address, location: best.location,
    googlePlaceId: placeData.googlePlaceId, category: best.category,
    website: placeData.website || null, phone: placeData.phone || null
  });
  const venue = await d.db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(globalPlaceId).get();
  return venue.exists ? asLink(globalPlaceId, venue.data()) : null;
}

/** The place for one clip's mentions, or null. */
async function linkFor(d, clip) {
  const mentions = Array.isArray(clip.placeMentions) ? clip.placeMentions : [];
  const center = clip.location && Number.isFinite(clip.location.lat) ? clip.location : null;
  if (!mentions.length || !clip.metro || !center) return null;
  for (const mention of mentions.slice(0, 3)) {
    const ours = await findOurVenue(d, mention.name, clip.metro);
    if (ours) return { ...ours, how: 'ours' };
  }
  for (const mention of mentions.slice(0, 2)) {
    const made = await findOnTheMap(d, mention.name, center, clip.metro);
    if (made) return { ...made, how: 'map' };
  }
  return null;
}

/**
 * Links active clips that name a place but have none. `limit` caps the clips
 * tried in one run; ?dryRun reports without writing (and without making venues).
 */
async function linkUnlinkedClips({ limit = 80, dryRun = false, retryAll = false, untilMs = Infinity, clock = Date.now } = {}, overrides = {}) {
  const d = deps(overrides);
  const now = d.now();
  // retryAll: also the clips tried recently (after the lookup itself improved)
  const staleBefore = retryAll ? now.toISOString() : new Date(now.getTime() - RETRY_DAYS * 86400000).toISOString();
  const snap = await d.db.collection(CLIPS).where('status', '==', 'active').get();
  const todo = snap.docs.filter((doc) => {
    const c = doc.data();
    return !c.globalPlaceId && Array.isArray(c.placeMentions) && c.placeMentions.length && c.metro
      && (!c.venueLookupAt || c.venueLookupAt < staleBefore);
  }).slice(0, limit);

  const report = { tried: todo.length, linkedOurs: 0, linkedMap: 0, notFound: 0, errors: 0, sample: [] };
  for (const doc of todo) {
    // Out of time: the clips not reached have no venueLookupAt, so the next run takes them
    if (clock() >= untilMs) { report.notReached = todo.length - (report.linkedOurs + report.linkedMap + report.notFound + report.errors); break; }
    const clip = doc.data();
    try {
      if (dryRun) {
        const ours = await (async () => {
          for (const m of clip.placeMentions.slice(0, 3)) { const hit = await findOurVenue(d, m.name, clip.metro); if (hit) return hit; }
          return null;
        })();
        if (ours) report.linkedOurs++; else report.notFound++;
        if (report.sample.length < 20) report.sample.push(`${clip.placeMentions[0].name} → ${ours ? ours.placeName : '(map lookup on a real run)'}`);
        continue;
      }
      const link = await linkFor(d, clip);
      const update = { venueLookupAt: now.toISOString() };
      if (link) {
        Object.assign(update, {
          globalPlaceId: link.globalPlaceId, placeName: link.placeName,
          location: { lat: link.lat, lng: link.lng },
          geohash: geofire.geohashForLocation([link.lat, link.lng], 7),
          locationKind: 'venue'
        });
        if (link.how === 'ours') report.linkedOurs++; else report.linkedMap++;
        if (report.sample.length < 20) report.sample.push(`${clip.placeMentions[0].name} → ${link.placeName} (${link.how})`);
      } else {
        report.notFound++;
      }
      await doc.ref.update(update);
    } catch (error) {
      report.errors++;
      console.warn(`[reel-venues] ${doc.id}: ${error.message}`);
    }
  }
  if (!dryRun && (report.linkedOurs || report.linkedMap)) {
    report.catalog = await require('./reelCatalog').rebuildCatalog({ db: d.db, now });
  }
  return report;
}

module.exports = { linkUnlinkedClips, linkFor, findOurVenue, nameVariants, digitsForNumberWords, sameName };
