// backend/services/knownByService.js
// "Followed by Brittany, Sal + 2 you know" on people cards (Wes, 2026-12-09:
// "We want users that are looking to expand their network to know if someone
// they know also knows and follow a person"). For each card: which of the
// viewer's connections and the people they follow also follow that person.
// Connecting follows both ways (connectionController.ensureFollows), so a
// card's `followers` covers connections too.
//
// Additive fields on each card: `knownBy` (up to 3 { id, displayName,
// profilePicture }, connections first) and `knownByCount` (how many in all).
// PEOPLE_KNOWN_BY=false stops sending them; older apps ignore them.
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { isHiddenAccount, HIDDEN_ACCOUNT_FIELDS } = require('./hiddenAccounts');
const { nameOf, photoOf } = require('./userLookup');
const { defaultFollowIds } = require('./defaultAccounts');

const SHOWN = 3;
// Read a couple past SHOWN so a hidden account among them doesn't leave a gap
const READ_AHEAD = SHOWN + 2;

/**
 * Pure: who among `followers` the viewer knows, best first.
 * `bridgeRank` maps a known person's id to 0 (connection) or 1 (follow).
 */
function rankKnownFollowers(followers, bridgeRank, cardId) {
  const seen = new Set();
  const matches = [];
  (Array.isArray(followers) ? followers : []).forEach((id, index) => {
    if (id === cardId || seen.has(id) || !bridgeRank.has(id)) return;
    seen.add(id);
    matches.push({ id, rank: bridgeRank.get(id), index });
  });
  return matches.sort((a, b) => (a.rank - b.rank) || (a.index - b.index)).map((m) => m.id);
}

/**
 * Pure: the people the viewer knows well enough to name. Connections rank
 * ahead of follows. The default accounts follow nearly everyone and every
 * new user follows them automatically, so they count only for someone
 * actually connected with them (Wes's family), and then come last. The
 * viewer and blocked people never count.
 */
function buildBridgeRank({ viewerId, following = [], connectedIds = [], excludeIds = new Set(), defaultIds = new Set() }) {
  const rank = new Map();
  const allowed = (id) => id && id !== viewerId && !excludeIds.has(id);
  connectedIds.forEach((id) => { if (allowed(id)) rank.set(id, defaultIds.has(id) ? 2 : 0); });
  following.forEach((id) => { if (allowed(id) && !defaultIds.has(id) && !rank.has(id)) rank.set(id, 1); });
  return rank;
}

const chunk = (list, size) => {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

async function readDocs(db, ids, fieldMask) {
  const result = new Map();
  for (const slice of chunk(ids, 100)) {
    const docs = await db.getAll(
      ...slice.map((id) => db.collection(COLLECTIONS.USERS).doc(id)),
      { fieldMask }
    );
    docs.forEach((d) => { if (d.exists) result.set(d.id, d.data()); });
  }
  return result;
}

/**
 * Adds knownBy/knownByCount to `cards` in place.
 * @param cards        API user cards (`id` or `_id`)
 * @param viewer       { viewerId, following, connectedIds, excludeIds }
 * @param followersOf  Map card id -> followers array already in hand (saves reads)
 */
async function decorateKnownBy(cards, viewer, { followersOf = new Map(), db = getFirestore() } = {}) {
  if (process.env.PEOPLE_KNOWN_BY === 'false') return;
  if (!Array.isArray(cards) || cards.length === 0) return;

  const defaultIds = await defaultFollowIds(db).catch(() => new Set());
  const bridgeRank = buildBridgeRank({ ...viewer, defaultIds });
  if (bridgeRank.size === 0) return;

  const cardId = (c) => c.id || c._id;
  const ids = [...new Set(cards.map(cardId).filter((id) => id && id !== viewer.viewerId))];
  const missing = ids.filter((id) => !followersOf.has(id));
  if (missing.length > 0) {
    const read = await readDocs(db, missing, ['followers']);
    read.forEach((data, id) => followersOf.set(id, data.followers || []));
  }

  const matchesOf = new Map();
  ids.forEach((id) => {
    const matches = rankKnownFollowers(followersOf.get(id), bridgeRank, id);
    if (matches.length > 0) matchesOf.set(id, matches);
  });
  if (matchesOf.size === 0) return;

  const toRead = new Set();
  matchesOf.forEach((matches) => matches.slice(0, READ_AHEAD).forEach((id) => toRead.add(id)));
  const people = await readDocs(db, [...toRead], [...HIDDEN_ACCOUNT_FIELDS, 'displayName', 'profilePicture', 'photoURL', 'photoUrl']);
  const hidden = new Set([...toRead].filter((id) => !people.has(id) || isHiddenAccount(people.get(id))));

  cards.forEach((card) => {
    const matches = (matchesOf.get(cardId(card)) || []).filter((id) => !hidden.has(id));
    if (matches.length === 0) return;
    const shown = matches.slice(0, SHOWN).filter((id) => people.has(id)).map((id) => ({
      id,
      displayName: nameOf(people.get(id)) || 'Someone',
      profilePicture: photoOf(people.get(id))
    }));
    if (shown.length === 0) return;
    card.knownBy = shown;
    card.knownByCount = matches.length;
  });
}

module.exports = { decorateKnownBy, rankKnownFollowers, buildBridgeRank };
