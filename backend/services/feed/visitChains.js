// backend/services/feed/visitChains.js
//
// One card per person per place (Wes, 2026-12-18, after Brittany's feedback:
// "I don't need to see every time Wes checks in to ymca"). A person's
// check-ins at one place are a CHAIN while each visit is no more than
// CHAIN_GAP_DAYS after the one before. The chain is drawn as ONE card: its
// newest visit, an ordinary `check_in` row with its own id (so likes,
// comments, delete and tap keep working), carrying `metadata.visitChain`.
// Every new visit replaces the card with a newer one, so it moves up the
// feed ("one card that keeps increasing in relevance and moves up").
//
// Also here: the feed's order (Wes, same day): recent first, with bounded
// nudges — a new place, a first visit and photos go up a few hours, a
// routine visit and a like go down a few. A nudge is hours, never tiers, so
// a month-old row can't outrank today's.
//
// Pure. The reads live in visitChainLookup.js.

const DAY_MS = 24 * 3600 * 1000;
const HOUR_MS = 3600 * 1000;

/** A visit joins the chain when it's at most this long after the previous one
 * (30 days: Wes's Rhino visits two weeks and an hour apart were two cards) */
const CHAIN_GAP_DAYS = 30;
/** "Routine": this many visits within ROUTINE_WINDOW_DAYS of the newest */
const ROUTINE_VISITS = 3;
const ROUTINE_WINDOW_DAYS = 14;
/** Member ids sent with a card (so a phone can drop the older card it shows) */
const MAX_MEMBER_IDS = 60;

const timeOf = (row) => {
  const t = row && row.timestamp;
  if (!t) return 0;
  if (typeof t.toDate === 'function') return t.toDate().getTime();
  if (typeof t._seconds === 'number') return t._seconds * 1000;
  const ms = new Date(t).getTime();
  return Number.isNaN(ms) ? 0 : ms;
};

const idOf = (row) => String(row._id || row.id || '');

/** Every place id a check-in row carries: the venue id and the save id */
const venueIds = (row) => {
  const m = (row && row.metadata) || {};
  return [m.globalPlaceId, m.placeId].filter((v) => typeof v === 'string' && v.length > 0);
};

const isCheckIn = (row) => !!row && row.type === 'check_in';

const samePlace = (a, b) => {
  const ids = new Set(venueIds(a));
  return venueIds(b).some((id) => ids.has(id));
};

/**
 * Split one person's visits at one place into chains, newest first.
 * `visits` in any order; returns arrays of rows, each newest first.
 */
function chainsOf(visits) {
  const ordered = [...visits].sort((a, b) => timeOf(b) - timeOf(a));
  const chains = [];
  let current = null;
  for (const row of ordered) {
    if (current && timeOf(current[current.length - 1]) - timeOf(row) <= CHAIN_GAP_DAYS * DAY_MS) {
      current.push(row);
    } else {
      current = [row];
      chains.push(current);
    }
  }
  return chains;
}

/** What a card says about its chain */
function describeChain(chain, { capped = false } = {}) {
  const newest = timeOf(chain[0]);
  const recentVisits = chain.filter((r) => newest - timeOf(r) <= ROUTINE_WINDOW_DAYS * DAY_MS).length;
  return {
    visits: chain.length,
    // The lookup hit its limit: there may be more visits than counted
    capped: !!capped,
    since: new Date(timeOf(chain[chain.length - 1])).toISOString(),
    recentVisits,
    routine: recentVisits >= ROUTINE_VISITS,
    activityIds: chain.slice(0, MAX_MEMBER_IDS).map(idOf)
  };
}

/**
 * Decide each candidate check-in: shown as its chain's card, or folded into
 * a newer one. `visitsFor(row)` returns every visit the viewer may see by
 * that person at that place (the row itself included or not), newest first,
 * and whether the read was capped. Returns Map(id → { folded, chain }).
 * A row older than everything the capped read returned is folded: newer
 * visits exist that the read didn't reach.
 */
function judge(candidates, visitsFor) {
  const out = new Map();
  for (const row of candidates) {
    if (!isCheckIn(row)) continue;
    const { visits, capped } = visitsFor(row);
    const id = idOf(row);
    const all = visits.some((v) => idOf(v) === id) ? visits : [...visits, row];
    const mine = all.filter((v) => idOf(v) === id || samePlace(v, row));
    const chains = chainsOf(mine);
    const chain = chains.find((c) => c.some((v) => idOf(v) === id));
    const oldestRead = visits.length ? Math.min(...visits.map(timeOf)) : Infinity;
    const beyondRead = capped && !visits.some((v) => idOf(v) === id) && timeOf(row) < oldestRead;
    if (beyondRead || !chain || idOf(chain[0]) !== id) {
      out.set(id, { folded: true });
      continue;
    }
    // A first visit: the only one, and the read wasn't cut short
    const isOnlyChain = chains.length === 1;
    const description = describeChain(chain, { capped: capped && chain === chains[chains.length - 1] });
    out.set(id, {
      folded: false,
      chain: { ...description, firstVisit: isOnlyChain && chain.length === 1 && !capped }
    });
  }
  return out;
}

/** The row with its chain stamped (a new object; the input is untouched) */
const withChain = (row, chain) => (chain
  ? { ...row, metadata: { ...(row.metadata || {}), visitChain: chain } }
  : row);

/**
 * Apply a judgement to a list: folded rows leave, shown check-ins carry
 * their chain. Order is kept.
 */
function applyJudgement(rows, judgement) {
  const out = [];
  for (const row of rows) {
    const verdict = judgement.get(idOf(row));
    if (verdict && verdict.folded) continue;
    out.push(verdict ? withChain(row, verdict.chain) : row);
  }
  return out;
}

// MARK: - Order

/** Hours a row is moved up (+) or down (−) from its time */
const NUDGE_HOURS = {
  newPlace: 6,
  firstVisit: 6,
  photo: 3,
  moment: 3,
  routineVisit: -4,
  reaction: -3,
  closeFriend: 2,
  connection: 1
};

const PHOTO_TYPES = new Set(['photo_uploaded']);
const MOMENT_TYPES = new Set(['video_uploaded']);
const PLACE_TYPES = new Set(['place_added', 'place_discovered']);
const REACTION_TYPES = new Set([
  'place_liked', 'global_place_liked', 'comment_liked', 'video_liked', 'circle_liked',
  'reaction_added', 'place_commented', 'comment_added', 'circle_commented'
]);

/**
 * The hours a row is nudged. `viewer` says how close the actor is:
 * { closeFriends: Set, connections: Set } of actor ids (either may be absent).
 */
function nudgeHours(row, viewer = {}) {
  let hours = 0;
  const chain = (row.metadata || {}).visitChain;
  if (PLACE_TYPES.has(row.type)) hours += NUDGE_HOURS.newPlace;
  else if (PHOTO_TYPES.has(row.type)) hours += NUDGE_HOURS.photo;
  else if (MOMENT_TYPES.has(row.type)) hours += NUDGE_HOURS.moment;
  else if (REACTION_TYPES.has(row.type)) hours += NUDGE_HOURS.reaction;
  else if (isCheckIn(row) && chain) {
    if (chain.firstVisit) hours += NUDGE_HOURS.firstVisit;
    else if (chain.routine) hours += NUDGE_HOURS.routineVisit;
  }
  const actor = String(row.actorId || '');
  if (viewer.closeFriends && viewer.closeFriends.has(actor)) hours += NUDGE_HOURS.closeFriend;
  else if (viewer.connections && viewer.connections.has(actor)) hours += NUDGE_HOURS.connection;
  return hours;
}

/** Most nudge any row can get, either way: the bound that keeps recency first */
const MAX_NUDGE_HOURS = Math.max(
  NUDGE_HOURS.newPlace + NUDGE_HOURS.closeFriend,
  Math.abs(NUDGE_HOURS.routineVisit)
);

/** When the row counts as having happened, for ordering */
const rankTime = (row, viewer) => timeOf(row) + nudgeHours(row, viewer) * HOUR_MS;

/**
 * The rows in feed order, each with `rankAt` (ISO). Ties keep time order,
 * then the input's order.
 */
function rank(rows, viewer = {}) {
  return rows
    .map((row, index) => ({ row, index, at: rankTime(row, viewer) }))
    .sort((a, b) => (b.at - a.at) || (timeOf(b.row) - timeOf(a.row)) || (a.index - b.index))
    .map(({ row, at }) => ({ ...row, rankAt: new Date(at).toISOString() }));
}

module.exports = {
  CHAIN_GAP_DAYS,
  ROUTINE_VISITS,
  ROUTINE_WINDOW_DAYS,
  MAX_MEMBER_IDS,
  NUDGE_HOURS,
  MAX_NUDGE_HOURS,
  applyJudgement,
  chainsOf,
  describeChain,
  isCheckIn,
  judge,
  nudgeHours,
  rank,
  rankTime,
  samePlace,
  timeOf,
  venueIds,
  withChain
};
