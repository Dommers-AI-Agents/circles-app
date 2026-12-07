// backend/services/beer/brewsRatingsService.js
//
// Brew Journal ratings and their in-widget social life: the network feed,
// a beer's ratings from people you know, cheers, comments, reports and two
// throttled pushes. Shaped on workoutFeedService (one collection with an
// audience field, readers re-checked against live connections on every read,
// so a disconnect revokes access with no cleanup) plus Dog Park's block and
// hidden-account filtering and `before` cursor.
//
// RULE (Wes, 2026-10-01, re-confirmed 2026-12-07): nothing here ever writes
// to the home Activity feed. Social stays inside the widget.
//
// The person's journal itself lives in their own widget documents (offline
// safe, never pruned); the phone mirrors each entry here with an idempotent
// PUT keyed by the entry id, so a retry never doubles a rating.

const crypto = require('crypto');
const { getFirestore } = require('../../config/firebase');
const { COLLECTIONS } = require('../../models/FirestoreModels');
const { ServiceError } = require('../../utils/serviceError');
const { clean } = require('../../utils/text');
const { getConnectedUserIds, getInnerCircleGrantorLists } = require('../../utils/networkAccess');
const { followingOf } = require('../viewerContext');
const { queryInChunks } = require('../../utils/firestoreChunks');
const { isHiddenAccount } = require('../hiddenAccounts');
const { beerView } = require('./beerCatalogService');

const RATINGS = 'beerRatings';
const CHEERS = 'beerCheers';
const COMMENTS = 'beerComments';
const AUDIENCES = ['followers', 'connections', 'innerCircle', 'private'];
const PAGE = 30;
const BEER_RATINGS_SCAN = 150;
const NOTE_MAX = 500;
const COMMENT_MAX = 500;
const PUSH_WINDOW_MS = 6 * 3600 * 1000;

const monthKeyOf = (date) => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
const isEntryId = (id) => /^[A-Za-z0-9-]{8,64}$/.test(String(id || ''));
const ratingIdFor = (userId, entryId) => `${userId}_${entryId}`;
const half = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(5, Math.max(1, Math.round(n * 2) / 2)) : null;
};

/** The Fav Score, same formula as the app's BeerScore (overall counts double). Pure. */
function favScore(aspects) {
  const overall = half(aspects && aspects.overall);
  if (overall == null) return null;
  let total = overall * 2;
  let weight = 2;
  for (const k of ['look', 'aroma', 'taste', 'feel']) {
    const v = half(aspects[k]);
    if (v != null) { total += v; weight += 1; }
  }
  return Math.round((total / weight) * 20);
}

/** The phone's entry → the stored rating fields. Never trusts its shape. Pure. */
function normalizeRating(input, { userId, entryId, beerId }) {
  if (!input || typeof input !== 'object') throw new ServiceError(400, 'bad_rating', 'Nothing to save.');
  const aspects = {};
  for (const k of ['look', 'aroma', 'taste', 'feel', 'overall']) {
    const v = half(input.aspects && input.aspects[k]);
    if (v != null) aspects[k] = v;
  }
  const score = favScore(aspects);
  if (score == null) throw new ServiceError(400, 'bad_rating', 'Give it an overall rating.');
  const audience = AUDIENCES.includes(input.audience) ? input.audience : 'followers';
  const created = Date.parse(input.createdAt);
  const createdAt = Number.isFinite(created) && created <= Date.now() + 60000 ? new Date(created).toISOString() : new Date().toISOString();
  const place = input.place && typeof input.place === 'object' && clean(input.place.id, 64) ? {
    globalPlaceId: clean(input.place.id, 64),
    name: clean(input.place.name, 80) || 'Somewhere',
    city: clean(input.place.city, 60) || null
  } : null;
  return {
    userId,
    entryId,
    beerId,
    aspects,
    score,
    notes: clean(input.notes, NOTE_MAX) || null,
    audience,
    audienceListId: audience === 'innerCircle' ? (clean(input.audienceListId, 64) || null) : null,
    place,
    monthKey: monthKeyOf(new Date(createdAt)),
    createdAt
  };
}

/** May `viewerId` see this rating? Pure (network facts passed in). */
function canSee(rating, viewerId, { connections, lists, following, blocked }) {
  if (rating.userId === viewerId) return true;
  if (blocked.has(rating.userId)) return false;
  switch (rating.audience) {
    case 'followers': return following.has(rating.userId) || connections.has(rating.userId);
    case 'connections': return connections.has(rating.userId);
    case 'innerCircle': {
      if (!connections.has(rating.userId)) return false;
      const granted = lists.get(rating.userId);
      return !!granted && (!rating.audienceListId || granted.has(rating.audienceListId));
    }
    default: return false; // private
  }
}

class BrewsRatingsService {
  get db() { return getFirestore(); }
  get ratings() { return this.db.collection(RATINGS); }

  async viewerNetwork(viewerId) {
    const [connections, lists, following, viewerSnap] = await Promise.all([
      getConnectedUserIds(viewerId),
      getInnerCircleGrantorLists(viewerId),
      followingOf(viewerId),
      this.db.collection(COLLECTIONS.USERS).doc(viewerId).get()
    ]);
    const viewer = viewerSnap.exists ? viewerSnap.data() : {};
    const blocked = new Set([...(viewer.blockedUsers || []), ...(viewer.blockedBy || [])]);
    return { connections, lists, following: new Set(following.map(String)), blocked };
  }

  async usersById(ids) {
    if (!ids.length) return {};
    const users = this.db.collection(COLLECTIONS.USERS);
    const docs = await this.db.getAll(...ids.map((id) => users.doc(id)));
    const out = {};
    for (const doc of docs) if (doc.exists) out[doc.id] = doc.data();
    return out;
  }

  /** Ratings → what the widget shows, hiding hidden/banned authors. */
  async present(rows, viewerId) {
    const users = await this.usersById([...new Set(rows.map((r) => r.userId))]);
    const cheered = new Set();
    if (rows.length) {
      const refs = rows.map((r) => this.db.collection(CHEERS).doc(`${r.id}_${viewerId}`));
      const snaps = await this.db.getAll(...refs);
      snaps.forEach((s, i) => { if (s.exists) cheered.add(rows[i].id); });
    }
    const beerIds = [...new Set(rows.map((r) => r.beerId))];
    const beers = {};
    if (beerIds.length) {
      const snaps = await this.db.getAll(...beerIds.map((id) => this.db.collection(COLLECTIONS.BEERS).doc(id)));
      for (const s of snaps) if (s.exists) beers[s.id] = s.data();
    }
    return rows
      .filter((r) => r.userId === viewerId || (users[r.userId] && !isHiddenAccount(users[r.userId]) && users[r.userId].banned !== true))
      .filter((r) => r.hidden !== true || r.userId === viewerId)
      .map((r) => {
        const user = users[r.userId] || {};
        const beer = beers[r.beerId];
        return {
          ratingId: r.id,
          userId: r.userId,
          userName: ((user.displayName || '').trim()) || 'Someone',
          avatarUrl: user.profilePicture || null,
          mine: r.userId === viewerId,
          beer: beer ? (({ breweryDescription, tastingNote, ...rest }) => rest)(beerView(r.beerId, beer)) : { id: r.beerId, name: 'A beer' },
          aspects: r.aspects,
          score: r.score,
          notes: r.notes || null,
          audience: r.userId === viewerId ? r.audience : undefined,
          place: r.place || null,
          createdAt: r.createdAt,
          cheersCount: r.cheersCount || 0,
          commentsCount: r.commentsCount || 0,
          cheered: cheered.has(r.id)
        };
      });
  }

  /** Save (create or replace) one journal entry's rating. Idempotent per entry. */
  async save({ userId, entryId, input }) {
    if (!isEntryId(entryId)) throw new ServiceError(400, 'bad_entry', 'That rating id looks wrong.');
    const beerId = String((input && input.beerId) || '');
    if (!/^[a-f0-9]{20}$/.test(beerId)) throw new ServiceError(400, 'bad_beer', 'Pick the beer first.');
    const rating = normalizeRating(input, { userId, entryId, beerId });
    const ref = this.ratings.doc(ratingIdFor(userId, entryId));
    const beerRef = this.db.collection(COLLECTIONS.BEERS).doc(beerId);
    const now = new Date().toISOString();
    await this.db.runTransaction(async (tx) => {
      // Every read before any write (Firestore transactions)
      const [snap, beerSnap] = await Promise.all([tx.get(ref), tx.get(beerRef)]);
      if (!beerSnap.exists) throw new ServiceError(404, 'beer_not_found', 'We couldn’t find that beer.');
      const old = snap.exists ? snap.data() : null;
      const movedFrom = old && old.beerId !== beerId ? this.db.collection(COLLECTIONS.BEERS).doc(old.beerId) : null;
      const movedSnap = movedFrom ? await tx.get(movedFrom) : null;
      tx.set(ref, { ...rating, cheersCount: old ? old.cheersCount || 0 : 0, commentsCount: old ? old.commentsCount || 0 : 0, updatedAt: now });
      if (!old || movedFrom) tx.set(beerRef, { ratingsCount: (beerSnap.data().ratingsCount || 0) + 1 }, { merge: true });
      if (movedSnap && movedSnap.exists) tx.set(movedFrom, { ratingsCount: Math.max(0, (movedSnap.data().ratingsCount || 0) - 1) }, { merge: true });
    });
    return { ratingId: ref.id, score: rating.score };
  }

  /** The person deleted an entry: the rating goes (its cheers/comments stay unreachable, never shown). */
  async remove({ userId, entryId }) {
    if (!isEntryId(entryId)) throw new ServiceError(400, 'bad_entry', 'That rating id looks wrong.');
    const ref = this.ratings.doc(ratingIdFor(userId, entryId));
    await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return;
      const beerRef = this.db.collection(COLLECTIONS.BEERS).doc(snap.data().beerId);
      const beerSnap = await tx.get(beerRef);
      tx.delete(ref);
      if (beerSnap.exists) tx.set(beerRef, { ratingsCount: Math.max(0, (beerSnap.data().ratingsCount || 0) - 1) }, { merge: true });
    });
    return { removed: true };
  }

  /** What the viewer's network (and the viewer) rated lately, newest first. */
  async feed(viewerId, { before = null, now = new Date() } = {}) {
    const net = await this.viewerNetwork(viewerId);
    const authors = [...new Set([viewerId, ...net.connections, ...net.following])].filter((id) => !net.blocked.has(id));
    const anchor = before && Number.isFinite(Date.parse(before)) ? new Date(before) : now;
    const months = [monthKeyOf(anchor), monthKeyOf(new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() - 1, 1)))];
    const perMonth = await Promise.all(months.map((month) =>
      queryInChunks(authors, (chunk) => this.ratings.where('monthKey', '==', month).where('userId', 'in', chunk).get())));
    const rows = [];
    for (const doc of perMonth.flat()) {
      const data = doc.data();
      if (before && !(data.createdAt < before)) continue;
      if (!canSee(data, viewerId, net)) continue;
      rows.push({ id: doc.id, ...data });
    }
    rows.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    const page = rows.slice(0, PAGE);
    // Older months may hold more; the client asks again with `before` until a page comes back empty
    const hasMore = rows.length > PAGE || page.length > 0;
    return { ratings: await this.present(page, viewerId), hasMore, next: page.length ? page[page.length - 1].createdAt : null };
  }

  /** One beer's ratings the viewer may see, with the network average. */
  async forBeer(viewerId, beerId) {
    if (!/^[a-f0-9]{20}$/.test(String(beerId || ''))) throw new ServiceError(400, 'bad_beer', 'That beer link looks wrong.');
    const [net, snap] = await Promise.all([
      this.viewerNetwork(viewerId),
      this.ratings.where('beerId', '==', beerId).orderBy('createdAt', 'desc').limit(BEER_RATINGS_SCAN).get()
    ]);
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r) => canSee(r, viewerId, net));
    const ratings = await this.present(rows.slice(0, 40), viewerId);
    const others = ratings.filter((r) => !r.mine);
    const average = others.length ? Math.round(others.reduce((n, r) => n + r.score, 0) / others.length) : null;
    return { ratings, networkAverage: average, networkCount: others.length };
  }

  /** A rating the viewer may see, or a 404 (never says "exists but hidden"). */
  async visible(ratingId, viewerId) {
    const snap = await this.ratings.doc(String(ratingId || '')).get();
    if (!snap.exists) throw new ServiceError(404, 'rating_not_found', 'That rating isn’t available.');
    const data = { id: snap.id, ...snap.data() };
    if (data.userId !== viewerId) {
      const net = await this.viewerNetwork(viewerId);
      if (!canSee(data, viewerId, net) || data.hidden === true) throw new ServiceError(404, 'rating_not_found', 'That rating isn’t available.');
    }
    return data;
  }

  async rating(ratingId, viewerId) {
    const data = await this.visible(ratingId, viewerId);
    const [row] = await this.present([data], viewerId);
    if (!row) throw new ServiceError(404, 'rating_not_found', 'That rating isn’t available.');
    return row;
  }

  /** Cheers on / off. One per person per rating; the count moves in the same transaction. */
  async cheer({ ratingId, userId, on }) {
    const rating = await this.visible(ratingId, userId);
    const ref = this.ratings.doc(rating.id);
    const cheerRef = this.db.collection(CHEERS).doc(`${rating.id}_${userId}`);
    const changed = await this.db.runTransaction(async (tx) => {
      const [r, c] = await Promise.all([tx.get(ref), tx.get(cheerRef)]);
      if (!r.exists || c.exists === on) return false;
      if (on) tx.set(cheerRef, { ratingId: rating.id, ratingOwnerId: rating.userId, userId, createdAt: new Date().toISOString() });
      else tx.delete(cheerRef);
      tx.set(ref, { cheersCount: Math.max(0, (r.data().cheersCount || 0) + (on ? 1 : -1)) }, { merge: true });
      return true;
    });
    if (changed && on && rating.userId !== userId) await this.pushTo(rating, userId, 'brews_cheer');
    const fresh = await ref.get();
    return { cheered: on, cheersCount: (fresh.exists && fresh.data().cheersCount) || 0 };
  }

  async comments(ratingId, viewerId) {
    const rating = await this.visible(ratingId, viewerId);
    const net = await this.viewerNetwork(viewerId);
    const snap = await this.db.collection(COMMENTS).where('ratingId', '==', rating.id).orderBy('createdAt', 'asc').limit(200).get();
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((c) => !net.blocked.has(c.userId) && c.hidden !== true);
    const users = await this.usersById([...new Set(rows.map((c) => c.userId))]);
    return rows
      .filter((c) => c.userId === viewerId || (users[c.userId] && !isHiddenAccount(users[c.userId]) && users[c.userId].banned !== true))
      .map((c) => ({
        commentId: c.id,
        userId: c.userId,
        userName: ((users[c.userId] && users[c.userId].displayName) || '').trim() || 'Someone',
        avatarUrl: (users[c.userId] && users[c.userId].profilePicture) || null,
        text: c.text,
        createdAt: c.createdAt,
        canDelete: c.userId === viewerId || rating.userId === viewerId
      }));
  }

  async addComment({ ratingId, userId, text }) {
    const body = clean(text, COMMENT_MAX);
    if (!body) throw new ServiceError(400, 'empty_comment', 'Write something first.');
    const rating = await this.visible(ratingId, userId);
    const id = crypto.randomUUID();
    const comment = { ratingId: rating.id, ratingOwnerId: rating.userId, userId, text: body, createdAt: new Date().toISOString() };
    const ref = this.ratings.doc(rating.id);
    await this.db.runTransaction(async (tx) => {
      const r = await tx.get(ref);
      tx.set(this.db.collection(COMMENTS).doc(id), comment);
      if (r.exists) tx.set(ref, { commentsCount: (r.data().commentsCount || 0) + 1 }, { merge: true });
    });
    if (rating.userId !== userId) await this.pushTo(rating, userId, 'brews_comment', body);
    return { commentId: id };
  }

  async deleteComment({ commentId, userId }) {
    const ref = this.db.collection(COMMENTS).doc(String(commentId || ''));
    const snap = await ref.get();
    if (!snap.exists) return { removed: true };
    const c = snap.data();
    if (c.userId !== userId && c.ratingOwnerId !== userId) throw new ServiceError(403, 'not_yours', 'You can only delete your own comments.');
    const ratingRef = this.ratings.doc(c.ratingId);
    await this.db.runTransaction(async (tx) => {
      const r = await tx.get(ratingRef);
      tx.delete(ref);
      if (r.exists) tx.set(ratingRef, { commentsCount: Math.max(0, (r.data().commentsCount || 0) - 1) }, { merge: true });
    });
    return { removed: true };
  }

  /** One report per person per item; three reports hide it pending review. */
  async report({ userId, ratingId, commentId, reason, details }) {
    let item;
    let type;
    if (commentId) {
      const snap = await this.db.collection(COMMENTS).doc(String(commentId)).get();
      if (!snap.exists) throw new ServiceError(404, 'not_found', 'That comment is gone.');
      await this.visible(snap.data().ratingId, userId);
      item = { id: snap.id, ...snap.data() };
      type = 'beer_comment';
    } else {
      item = await this.visible(ratingId, userId);
      type = 'beer_rating';
    }
    if (item.userId === userId) throw new ServiceError(400, 'own_item', 'You can’t report your own post.');
    const now = new Date().toISOString();
    const reportId = `${type}_${item.id}_${userId}`.replace(/[/.]/g, '_');
    try {
      await this.db.collection(COLLECTIONS.REPORTS).doc(reportId).create({
        type: 'content', reporterId: userId, reportedItemId: item.id, reportedItemType: type, reportedUserId: item.userId,
        reason: clean(reason, 60) || 'inappropriate', details: clean(details, 500) || '', status: 'pending', createdAt: now, updatedAt: now
      });
    } catch {
      return { ok: true, alreadyReported: true };
    }
    const count = await this.db.collection(COLLECTIONS.REPORTS).where('reportedItemId', '==', item.id).count().get();
    if (count.data().count >= 3) {
      await this.db.collection(type === 'beer_comment' ? COMMENTS : RATINGS).doc(item.id).set({ hidden: true }, { merge: true });
    }
    return { ok: true };
  }

  /** A cheer or a comment → one push per rating per 6 hours per kind. */
  async pushTo(rating, actorId, type, text = null) {
    try {
      // Loaded here: the push stack starts Firebase Messaging, which pure callers don't need
      const notifyQuiet = require('../notifyQuiet');
      const { claimPushSlot } = require('../activityPushPrefs');
      if (!(await claimPushSlot(type, rating.userId, rating.id, Date.now(), PUSH_WINDOW_MS))) return;
      const [actorSnap, beerSnap] = await Promise.all([
        this.db.collection(COLLECTIONS.USERS).doc(actorId).get(),
        this.db.collection(COLLECTIONS.BEERS).doc(rating.beerId).get()
      ]);
      const who = ((actorSnap.exists && actorSnap.data().displayName) || '').trim() || 'Someone';
      const beer = (beerSnap.exists && beerSnap.data().name) || 'your beer';
      const push = type === 'brews_cheer'
        ? { title: `🍻 ${who} cheered your ${beer}`, body: `Your rating: ${rating.score}` }
        : { title: `💬 ${who} on your ${beer}`, body: String(text || '').slice(0, 120) };
      notifyQuiet.sendInBackground(rating.userId, { type, ...push, data: { widgetId: 'brews', ratingId: rating.id } });
    } catch (error) {
      console.warn(`[brews] push skipped: ${error.message}`);
    }
  }
}

module.exports = Object.assign(new BrewsRatingsService(), {
  favScore, normalizeRating, canSee, monthKeyOf, RATINGS, CHEERS, COMMENTS
});
