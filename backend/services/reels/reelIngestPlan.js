// backend/services/reels/reelIngestPlan.js — which YouTube searches tonight's
// import runs (Reels for You, 2026-12-15). Pure.
//
// Half the budget goes to LOCAL searches ("coffee shop Charlotte") for the
// cities our people's places cluster in, so the feed can start near you;
// the rest to the general searches for every interest. Each list rotates by
// the day, so over a week or two every interest × query (× city) gets a turn.
const { REEL_INTERESTS } = require('../../config/reelInterests');

/** All general searches: every query of every interest that isn't local-only. */
function generalSearches(interests = REEL_INTERESTS) {
  return interests.filter((i) => !i.localOnly)
    .flatMap((i) => i.queries.map((query) => ({ interestId: i.id, query, metro: null })));
}

/** All local searches: each local-friendly query in each city ("<query> <City>"). */
function localSearches(metros, interests = REEL_INTERESTS) {
  return metros.flatMap((metro) => interests.filter((i) => i.localFriendly)
    .flatMap((i) => i.queries.map((query) => ({ interestId: i.id, query: `${query} ${metro.city}${metro.stateCode ? ` ${metro.stateCode}` : ''}`, metro: metro.cityKey }))));
}

/** n items from a list, starting at a day-rotating offset (wraps). */
function rotate(list, day, n) {
  if (list.length === 0 || n <= 0) return [];
  const start = ((day * n) % list.length + list.length) % list.length;
  return Array.from({ length: Math.min(n, list.length) }, (_, k) => list[(start + k) % list.length]);
}

/** The other cities' searches, query by query, so one night touches many cities. */
function localSearchesAcrossCities(metros, interests = REEL_INTERESTS) {
  return interests.filter((i) => i.localFriendly).flatMap((i) => i.queries.flatMap((query) => metros.map((metro) => (
    { interestId: i.id, query: `${query} ${metro.city}${metro.stateCode ? ` ${metro.stateCode}` : ''}`, metro: metro.cityKey }))));
}

/** The first city (the launch market) keeps this share of the night's local searches. */
const LEAD_SHARE = 0.3;

/**
 * Tonight's searches. `metros`: [{cityKey, city}] in priority order (Charlotte
 * first). `day`: days since epoch. Half local, half general, interleaved so a
 * budget cut short still covers both. The first city gets LEAD_SHARE of the
 * local half; the others share the rest, a few cities each night.
 */
function planSearches({ metros = [], day = 0, maxSearches = 40, interests = REEL_INTERESTS } = {}) {
  const localBudget = metros.length ? Math.ceil(maxSearches / 2) : 0;
  const others = metros.slice(1);
  const leadBudget = others.length ? Math.ceil(localBudget * LEAD_SHARE) : localBudget;
  const lead = rotate(localSearches(metros.slice(0, 1), interests), day, leadBudget);
  const rest = rotate(localSearchesAcrossCities(others, interests), day, localBudget - lead.length);
  const local = [];
  for (let i = 0; i < lead.length || i < rest.length; i++) {
    if (i < lead.length) local.push(lead[i]);
    if (i < rest.length) local.push(rest[i]);
  }
  const general = rotate(generalSearches(interests), day, maxSearches - local.length);
  const out = [];
  for (let i = 0; out.length < maxSearches && (i < local.length || i < general.length); i++) {
    if (i < local.length) out.push(local[i]);
    if (i < general.length && out.length < maxSearches) out.push(general[i]);
  }
  return out;
}

/** Local clips can be older (fewer exist); general ones stay fresh. */
function publishedAfterFor(search, now) {
  const days = search.metro ? 730 : 180;
  return new Date(now.getTime() - days * 86400000).toISOString();
}

/** Alternate the sort by day: most-viewed one night, newest the next. */
const orderFor = (day) => (day % 2 === 0 ? 'viewCount' : 'relevance');

module.exports = { planSearches, generalSearches, localSearches, localSearchesAcrossCities, rotate, publishedAfterFor, orderFor, LEAD_SHARE };
