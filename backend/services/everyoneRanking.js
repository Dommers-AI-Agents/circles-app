// services/everyoneRanking.js
//
// The order of the full "People on FavCircles" list (Discover → See all;
// Wes, 2026-12-10): "people you may know first, then location nearest you,
// then everyone else".
//
//   tier 0  people you may know: followed by people you know (your
//           connections and the people you follow; the default accounts,
//           which every new user follows, don't count), or they follow you.
//           Most people you know first.
//   tier 1  near you: within 160 km of you (their GPS, else where their
//           places are), in the Nearby list's distance bands, bigger and
//           more active collections first inside a band.
//   tier 2  everyone else: biggest collections, then newest sign-ups.
//
// Inside every tier, people you haven't followed yet come before the ones
// you follow, and an open request comes last (the list's old rule, kept).
// Pure: the controller reads the data and passes it in.
const geofire = require('geofire-common');

const NEAR_KM = 160;
const band = (km) => (km <= 2 ? 0 : km <= 10 ? 1 : km <= 40 ? 2 : km <= NEAR_KM ? 3 : 4);
const WEEK_MS = 7 * 86400000;

/**
 * @param candidates [{ id, placesCount, joinedMs, lastActiveMs, coords: {latitude, longitude} | null }]
 * @param ctx { origin, knownByCount: Map<id, n>, followsYou: Set, following: Set, pending: Set, now }
 * @returns [{ id, tier, mutuals, distanceKm }] in display order
 */
function rankEveryone(candidates, { origin = null, knownByCount = new Map(), followsYou = new Set(), following = new Set(), pending = new Set(), now = Date.now() } = {}) {
  const rows = candidates.map((c) => {
    const mutuals = knownByCount.get(c.id) || 0;
    const mayKnow = mutuals > 0 || followsYou.has(c.id);
    let distanceKm = null;
    if (origin && c.coords && Number.isFinite(c.coords.latitude) && Number.isFinite(c.coords.longitude)) {
      distanceKm = geofire.distanceBetween([origin.latitude, origin.longitude], [c.coords.latitude, c.coords.longitude]);
    }
    const near = distanceKm !== null && distanceKm <= NEAR_KM;
    const tier = mayKnow ? 0 : near ? 1 : 2;
    const relation = pending.has(c.id) ? 2 : following.has(c.id) ? 1 : 0;
    const recent = c.lastActiveMs && now - c.lastActiveMs <= WEEK_MS ? 30 : c.lastActiveMs && now - c.lastActiveMs <= 4 * WEEK_MS ? 10 : 0;
    return { ...c, mutuals, mayKnow, distanceKm, tier, relation, activity: (c.placesCount || 0) + recent };
  });
  rows.sort((a, b) => (a.tier - b.tier) || (a.relation - b.relation)
    || (a.tier === 0 ? (b.mutuals - a.mutuals) || ((followsYou.has(b.id) ? 1 : 0) - (followsYou.has(a.id) ? 1 : 0)) : 0)
    || (a.tier === 1 ? (band(a.distanceKm) - band(b.distanceKm)) || (b.activity - a.activity) : 0)
    || ((b.placesCount || 0) - (a.placesCount || 0))
    || ((b.joinedMs || 0) - (a.joinedMs || 0)));
  return rows.map(({ id, tier, mutuals, distanceKm }) => ({ id, tier, mutuals, distanceKm }));
}

/**
 * The people the viewer knows, for "followed by people you know": their
 * connections and the people they follow, minus the default accounts and
 * anyone blocked. Pure.
 */
function knownPeople({ connectedIds = [], following = [], defaultIds = new Set(), excludeIds = new Set(), viewerId = null }) {
  const out = new Set();
  [...connectedIds, ...following].forEach((id) => {
    if (id && id !== viewerId && !defaultIds.has(id) && !excludeIds.has(id)) out.add(id);
  });
  return out;
}

/** Pure: how many of the people you know follow each person. `followingOf`: Map<knownId, string[]> */
function countKnownBy(followingOf) {
  const counts = new Map();
  for (const list of followingOf.values()) {
    new Set(list || []).forEach((id) => counts.set(id, (counts.get(id) || 0) + 1));
  }
  return counts;
}

module.exports = { rankEveryone, knownPeople, countKnownBy, NEAR_KM };
