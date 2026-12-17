// backend/services/reels/reelRanker.js — picks the next page of Reels for You
// (2026-12-15). Pure: candidates, the person's profile and where they are in,
// an ordered page out. Randomness is injected so tests are exact.
//
// Wes: "default the algorithm to pick places near you and expand as needed
// for variety and content", friends' Moments mixed in.
//
//   score = 0.35 interest match + 0.25 quality + 0.20 nearness
//         + 0.10 freshness + 0.10 channel/friend affinity
//         (+0.15 for a friend's Moment) − seen recently
//
// Near first: the page fills from within 25 km, widens to 150 km, then
// anywhere, only when the nearer pool can't fill two pages. Clips with no
// place (comedy, pets) are "anywhere" and hold at most 40% of a page while
// near content exists, and never before the page's first 3 near clips
// (Wes, 2026-12-17: "always supposed to start with content selected and
// nearest to you first"). A clip that names a place we couldn't put on the
// map (`elsewhere`: Amritsar, Xi'an) is FAR, not anywhere. About 1 in 7 slots explores outside your interests.
// Never the same channel twice in a row, at most 3 in a row on one interest
// (when you picked two or more),
// at least one friend's Moment in every 5 when there are any, at most 2. Session rules:
// two fast swipes in a row → a different interest and a sure bet first;
// three finished in one interest → two more of it, then something else.

const TIERS_KM = [25, 150];
const ANYWHERE = 2;
const SEEN_HIDE_DAYS = 7;
const SEEN_SOFT_DAYS = 30;
const EXPLORE_EVERY = 7;
const MAX_UNLOCATED_SHARE = 0.4;
const NEAR_FIRST = 3;
const MAX_INTEREST_RUN = 3;
const MOMENT_EVERY = 5;
const MAX_MOMENTS_PER_FIVE = 2;

function distanceKm(a, b) {
  if (!a || !b || !Number.isFinite(a.lat) || !Number.isFinite(b.lat)) return null;
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const tierFor = (km) => (km === null ? ANYWHERE : km <= TIERS_KM[0] ? 0 : km <= TIERS_KM[1] ? 1 : ANYWHERE);
const squash = (x) => Math.tanh((x || 0) / 3);
const daysSince = (iso, now) => (iso ? (now - new Date(iso).getTime()) / 86400000 : Infinity);

/** Parses the client's recent outcomes "coffee:f,coffee:c,pets:w" (f fast skip, c completed, w watched). Pure. */
function parseSession(text) {
  return String(text || '').split(',').map((s) => s.trim()).filter(Boolean).slice(-8)
    .map((s) => { const [interest, outcome] = s.split(':'); return { interest: interest || null, outcome: outcome || 'w' }; });
}

/** What the session asks for right now. Pure. */
function sessionPlan(session) {
  const last = session.slice(-3);
  const lastTwo = session.slice(-2);
  if (lastTwo.length === 2 && lastTwo.every((s) => s.outcome === 'f')) {
    return { kind: 'bored', avoid: lastTwo.map((s) => s.interest).filter(Boolean) };
  }
  if (last.length === 3 && last.every((s) => s.outcome === 'c') && last.every((s) => s.interest && s.interest === last[0].interest)) {
    return { kind: 'streak', interest: last[0].interest };
  }
  return { kind: 'none' };
}

/**
 * candidates: [{ key, kind: 'youtube'|'moment', interests[], channel, quality 0–1,
 *   publishedAt, lat?, lng?, familySafe }]
 * profile: { interests[], nearMe, familyOnly, scores{}, channelScores{}, seen{key: iso},
 *   hidden{key: true}, hiddenChannels[] }
 * Returns [{ ...candidate, distanceKm, tier, score, why }].
 */
function rankPage({ candidates, profile = {}, origin = null, now = Date.now(), limit = 10, rng = Math.random, session = [], excluded = [] }) {
  const picked = new Set(profile.interests || []);
  const scores = profile.scores || {};
  const channelScores = profile.channelScores || {};
  const seen = profile.seen || {};
  const hidden = profile.hidden || {};
  const hiddenChannels = new Set(profile.hiddenChannels || []);
  const skip = new Set(excluded);
  const nearMe = profile.nearMe !== false && !!origin;
  const plan = sessionPlan(session);

  // 1. Who's eligible at all
  let pool = candidates.filter((c) => !skip.has(c.key) && !hidden[c.key] && !hiddenChannels.has(c.channel)
    && !(profile.familyOnly && c.kind === 'youtube' && !c.familySafe));
  const fresh = pool.filter((c) => daysSince(seen[c.key], now) > SEEN_HIDE_DAYS);
  if (fresh.length >= limit) pool = fresh;   // a person who's seen everything still gets a page

  // 2. Score
  const scored = pool.map((c) => {
    const km = origin ? distanceKm(origin, { lat: c.lat, lng: c.lng }) : null;
    const tier = tierFor(km);
    // "Local" only matches when the item really is near you (a Charlotte
    // Moment isn't local to someone in Seattle, 2026-12-15 probe)
    const interests = (c.interests || []).filter((i) => i !== 'local' || (km !== null && tier < ANYWHERE));
    const interestMatch = interests.length
      ? Math.max(...interests.map((i) => (picked.has(i) ? 0.6 : 0) + 0.4 * Math.max(0, squash(scores[i]))))
      : 0;
    const dislike = interests.length ? Math.min(0, ...interests.map((i) => squash(scores[i]))) : 0;
    const nearness = nearMe && km !== null ? Math.max(0, 1 - km / TIERS_KM[1]) : 0;
    const age = daysSince(c.publishedAt, now);
    const freshness = Number.isFinite(age) ? Math.exp(-age / 60) : 0;
    const affinity = Math.max(-1, squash(channelScores[c.channel]));
    // About one particular faraway city (Charlotte coffee shops, seen from
    // Seattle): still eligible once the feed widens, below general clips
    const farAway = nearMe && ((km !== null && tier === ANYWHERE) || c.elsewhere) ? 0.15 : 0;
    const seenDays = daysSince(seen[c.key], now);
    const seenPenalty = seenDays <= SEEN_HIDE_DAYS ? 1 : seenDays <= SEEN_SOFT_DAYS ? 0.4 : 0;
    const score = 0.35 * interestMatch + 0.25 * (c.quality || 0) + 0.20 * nearness + 0.10 * freshness
      + 0.10 * affinity + (c.kind === 'moment' ? 0.15 : 0) + 0.3 * dislike - seenPenalty - farAway;
    return { ...c, distanceKm: km === null ? null : Math.round(km * 10) / 10, tier, score,
      matches: interests.some((i) => picked.has(i)), localNow: interests.includes('local') };
  });

  // 3. Near first: the closest tier that can fill two pages of your interests
  let maxTier = ANYWHERE;
  if (nearMe) {
    for (let t = 0; t <= ANYWHERE; t++) {
      const enough = scored.filter((c) => c.tier <= t && (c.matches || picked.size === 0)).length;
      if (enough >= limit * 2 || t === ANYWHERE) { maxTier = t; break; }
    }
  }
  // "Anywhere" means no place at all (comedy, pets). A clip or Moment with a
  // place 800 km away is FAR, and waits until the feed has to widen
  // (2026-12-15 probe: a friend's NJ Moment on a Charlotte first page).
  const located = scored.filter((c) => c.distanceKm !== null && c.tier <= maxTier);
  // No place at all. A clip about a named place elsewhere is not one of these
  const unlocated = scored.filter((c) => c.distanceKm === null && !c.elsewhere);
  const inRange = maxTier === ANYWHERE ? scored : [...located, ...unlocated];
  const byScore = (a, b) => b.score - a.score;
  const main = inRange.filter((c) => c.matches || picked.size === 0).sort(byScore);
  const explore = inRange.filter((c) => !c.matches && picked.size > 0)
    .map((c) => ({ ...c, exploreScore: (c.quality || 0) + rng() * 0.3 })).sort((a, b) => b.exploreScore - a.exploreScore);
  const moments = inRange.filter((c) => c.kind === 'moment').sort(byScore);
  // The cap holds only while the page is still drawing from near you
  const nearContent = nearMe && maxTier < ANYWHERE && located.length > 0;
  const unlocatedCap = nearContent ? Math.floor(limit * MAX_UNLOCATED_SHARE) : limit;

  // 4. Assemble
  const page = [];
  const used = new Set();
  let unlocatedUsed = 0;
  let nearUsed = 0;
  // The page opens near you: nothing placeless before the first near clips
  const nearFirst = nearContent ? Math.min(NEAR_FIRST, located.length) : 0;
  const primary = (c) => (c.interests || [])[0] || null;
  const runOf = (interest) => {
    let n = 0;
    for (let i = page.length - 1; i >= 0 && primary(page[i]) === interest; i--) n++;
    return n;
  };
  const fits = (c, { ignoreRun = false, ignoreNearFirst = false } = {}) => {
    if (used.has(c.key)) return false;
    if (!ignoreNearFirst && c.distanceKm === null && nearUsed < nearFirst) return false;
    const prev = page[page.length - 1];
    if (prev && prev.channel && prev.channel === c.channel) return false;
    // Variety between YOUR interests: with only one picked there's nothing
    // to switch to, and the cap would turn every 4th clip into exploring
    if (!ignoreRun && picked.size >= 2 && primary(c) && runOf(primary(c)) >= MAX_INTEREST_RUN) return false;
    if (c.distanceKm === null && unlocatedUsed >= unlocatedCap) return false;
    // Friends' Moments are mixed in, not the whole feed: at most 2 in any 5
    if (c.kind === 'moment' && page.slice(-(MOMENT_EVERY - 1)).filter((p) => p.kind === 'moment').length >= MAX_MOMENTS_PER_FIVE) return false;
    return true;
  };
  const take = (c, why) => {
    used.add(c.key);
    if (c.distanceKm === null) unlocatedUsed++; else nearUsed++;
    page.push({ ...c, why });
  };

  // Session: bored → a sure bet from somewhere else; streak → lean in
  let streakLeft = plan.kind === 'streak' ? 2 : 0;
  if (plan.kind === 'bored') {
    const sure = [...main, ...explore].filter((c) => !(c.interests || []).some((i) => plan.avoid.includes(i)))
      .sort((a, b) => (b.quality || 0) - (a.quality || 0)).find((c) => fits(c));
    if (sure) take(sure, 'bored-switch');
  }

  let guard = 0;
  while (page.length < limit && guard++ < limit * 20) {
    const slot = page.length;
    let pick = null;
    if (streakLeft > 0) {
      pick = main.find((c) => (c.interests || []).includes(plan.interest) && fits(c, { ignoreRun: true }));
      if (pick) { streakLeft--; take(pick, 'streak'); continue; }
      streakLeft = 0;
    }
    const lastFive = page.slice(-(MOMENT_EVERY - 1));
    if (slot % MOMENT_EVERY === MOMENT_EVERY - 1 && !lastFive.some((c) => c.kind === 'moment')) {
      pick = moments.find((c) => fits(c));
      if (pick) { take(pick, 'friend'); continue; }
    }
    if (slot > 0 && slot % EXPLORE_EVERY === EXPLORE_EVERY - 1) {
      pick = explore.find((c) => fits(c));
      if (pick) { take(pick, 'explore'); continue; }
    }
    pick = main.find((c) => fits(c)) || explore.find((c) => fits(c))
      || [...main, ...explore].find((c) => !used.has(c.key) && fits(c, { ignoreRun: true }))
      // Near clips that can't go next (same channel twice): don't cut the page short
      || [...main, ...explore].find((c) => !used.has(c.key) && fits(c, { ignoreRun: true, ignoreNearFirst: true }));
    if (!pick) break;
    take(pick, pick.matches ? 'interest' : 'explore');
  }
  return page;
}

module.exports = { rankPage, distanceKm, tierFor, parseSession, sessionPlan, TIERS_KM, MAX_UNLOCATED_SHARE };
