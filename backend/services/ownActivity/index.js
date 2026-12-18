// backend/services/ownActivity/index.js
// The profile's Activity tab: the owner's own timeline and the month's
// summary. One query shape — activities by actorId, newest first — on the
// (actorId, timestamp desc) index the people row already uses. Filters are
// applied in memory (a filtered page may come back short; the client keeps
// paging on `nextCursor` until `hasMore` is false).
const admin = require('firebase-admin');
const { getFirestore } = require('../../config/firebase');
const { COLLECTIONS } = require('../../models/FirestoreModels');
const shape = require('./shape');
const { fetchCirclesById } = require('../circleLookup');
const { withCurrentCircle } = require('../activityFeedOverlay');
const { fillVenues } = require('../activityVenueFill');
const { fetchUsersById } = require('../userLookup');
const { serializeDoc } = require('../../models/FirestoreModels');
const { withStockPhoto } = require('../workoutStockPhoto');
const visitChains = require('../feed/visitChains');
const { judgeCheckIns } = require('../feed/visitChainLookup');

/** Your visits to one place are one row that moves up with each visit (Wes, 2026-12-18); ACTIVITY_FEED_SMART_ORDER=false turns it off */
const foldsVisits = () => process.env.ACTIVITY_FEED_SMART_ORDER !== 'false';

/** The page's circles as they are now (one batched read): circle rows show the current name and cover. */
async function circlesFor(rows) {
  const ids = rows.map((r) => (r.targetType === 'circle' ? r.targetId : r.circleId)).filter(Boolean);
  if (ids.length === 0) return new Map();
  try {
    return await fetchCirclesById(ids);
  } catch (error) {
    console.error('[own-activity] circle names failed:', error.message);
    return new Map();
  }
}

const PAGE_MAX = 50;
/** Rows read per page before filtering; a filter never needs more than this many round-trips per page. */
const SCAN_LIMIT = 80;
const SUMMARY_SCAN = 1000;
const HISTORY_SCAN = 5000;

const toTimestamp = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : admin.firestore.Timestamp.fromDate(d);
};

class OwnActivityService {
  constructor() { this.db = getFirestore(); }
  get activities() { return this.db.collection(COLLECTIONS.ACTIVITIES); }

  /**
   * A page of the owner's rows. `cursor` = the last row's ISO timestamp.
   * Returns { items, nextCursor, hasMore, filter }.
   */
  async list({ userId, filter = 'all', cursor = null, limit = 30, cards = false, foldVisits = false }) {
    const f = shape.normalizeFilter(filter);
    const want = Math.min(PAGE_MAX, Math.max(1, limit));
    let query = this.activities.where('actorId', '==', String(userId)).orderBy('timestamp', 'desc').limit(SCAN_LIMIT);
    const after = cursor ? toTimestamp(cursor) : null;
    if (after) query = query.startAfter(after);
    const snap = await query.get();
    const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const candidates = docs.filter((d) => shape.belongs(d, f));
    // Your visits to one place are one row: its newest visit, with the count.
    // An older visit on a later page folds into the row already shown. Your
    // own history: every visit counts, private ones too.
    const judgement = foldVisits && foldsVisits()
      ? await judgeCheckIns(candidates, { visible: (rows) => rows, db: this.db })
      : new Map();
    const kept = visitChains.applyJudgement(candidates, judgement).slice(0, want);
    // The cursor moves past everything scanned when nothing was cut by `want`,
    // else to the last kept row — so a filtered page never skips a row.
    const lastScanned = docs[docs.length - 1];
    const lastKept = kept[kept.length - 1];
    const cutByWant = kept.length === want && docs.indexOf(docs.find((d) => d.id === lastKept.id)) < docs.length - 1;
    const cursorDoc = cutByWant ? lastKept : lastScanned;
    const hasMore = snap.size === SCAN_LIMIT || cutByWant;
    // Rows about a person ("Followed Sal") show their current name
    const userIds = kept.filter((d) => d.targetType === 'user').map((d) => d.targetId);
    if (cards) userIds.push(String(userId));
    // Both shapes are filled side by side (one after the other doubled the wait)
    const keptIds = new Set(kept.map((k) => k.id));
    const [extras, circles, users, filled, filledCards] = await Promise.all([
      this.momentExtras(kept), circlesFor(kept), fetchUsersById(userIds), fillVenues(kept),
      cards ? fillVenues(snap.docs.filter((d) => keptIds.has(d.id)).map(serializeDoc)) : Promise.resolve(null)
    ]);
    // The same rows in the Home feed's shape (Wes, 2026-12-18: "make the
    // Activity cards prettier like the home page"): the app draws them with
    // the Home feed's cards. You're the actor; your own rows carry no
    // reactions of yours.
    const cardRows = cards
      ? filledCards
        .map((row) => withStockPhoto(withCurrentCircle(row, circles)))
        .map((row) => ({ ...row, actor: users.get(String(userId)) || null, isRead: true, userReaction: null, reactionSummary: [] }))
        .map((row) => {
          const verdict = judgement.get(String(row._id || row.id));
          return verdict && verdict.chain ? visitChains.withChain(row, verdict.chain) : row;
        })
      : undefined;
    return {
      ...(cardRows ? { cards: cardRows } : {}),
      filter: f,
      items: filled.map((d) => shape.presentItem(withCurrentCircle(d, circles),
        { ...(extras.get(d.targetId) || {}), targetUser: d.targetType === 'user' ? users.get(d.targetId) : undefined })),
      nextCursor: hasMore && cursorDoc ? isoOf(cursorDoc.timestamp || cursorDoc.createdAt) : null,
      hasMore
    };
  }

  /** Like and comment counts for the page's moments, one batched read. */
  async momentExtras(rows) {
    const ids = [...new Set(rows.filter((r) => shape.categoryOf(r.type) === 'moments' && r.targetId).map((r) => r.targetId))];
    const out = new Map();
    if (ids.length === 0) return out;
    try {
      const docs = await this.db.getAll(...ids.map((id) => this.db.collection(COLLECTIONS.PLACE_VIDEOS).doc(id)));
      for (const doc of docs) {
        if (!doc.exists) continue;
        const v = doc.data();
        out.set(doc.id, { likeCount: v.likeCount || 0, commentCount: v.commentCount || 0 });
      }
    } catch (error) {
      console.error('[own-activity] moment counts failed:', error.message);
    }
    return out;
  }

  /** The month's counts, streak, most visited place and "on this day". */
  /**
   * The last `months` months at a glance, newest first (Wes, 2026-12-18:
   * "tap on my activity dashboard to see more monthly history"). One read
   * of the window, grouped by the person's local month, each month the same
   * summary as the card. A month with nothing still appears, as zeros.
   */
  async history({ userId, months = 12, timezone = 'UTC', now = new Date() }) {
    const tz = validZone(timezone);
    const count = Math.max(1, Math.min(24, months));
    const keys = shape.lastMonthKeys(now, tz, count);
    const { start } = shape.monthBounds(keys[keys.length - 1], { now, timezone: tz });
    const snap = await this.activities.where('actorId', '==', String(userId))
      .where('timestamp', '>=', admin.firestore.Timestamp.fromDate(start))
      .orderBy('timestamp', 'desc').limit(HISTORY_SCAN).get();
    const byMonth = shape.groupByMonth(snap.docs.map((d) => ({ id: d.id, ...d.data() })), tz);
    return {
      timezone: tz,
      capped: snap.size === HISTORY_SCAN,
      months: keys.map((key) => {
        const { end } = shape.monthBounds(key, { now, timezone: tz });
        // A past month's streak is the one it ended with
        const asOf = end < now ? new Date(end.getTime() - 1) : now;
        const { onThisDay, ...summary } = shape.summarize(byMonth.get(key) || [], { now: asOf, timezone: tz });
        return { month: key, ...summary };
      })
    };
  }

  async summary({ userId, month, timezone = 'UTC', now = new Date() }) {
    const tz = validZone(timezone);
    const { key, start, end } = shape.monthBounds(month, { now, timezone: tz });
    const base = this.activities.where('actorId', '==', String(userId));
    const dayStart = shape.zonedMidnight(...shape.localDateKey(new Date(now.getTime() - 365.25 * 86400000), tz).split('-').map((n) => parseInt(n, 10)), tz);
    const dayEnd = new Date(dayStart.getTime() + 86400000);
    const [monthSnap, pastSnap] = await Promise.all([
      base.where('timestamp', '>=', admin.firestore.Timestamp.fromDate(start)).where('timestamp', '<', admin.firestore.Timestamp.fromDate(end))
        .orderBy('timestamp', 'desc').limit(SUMMARY_SCAN).get(),
      base.where('timestamp', '>=', admin.firestore.Timestamp.fromDate(dayStart)).where('timestamp', '<', admin.firestore.Timestamp.fromDate(dayEnd))
        .orderBy('timestamp', 'desc').limit(20).get()
    ]);
    const rows = monthSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const pastYearCheckIns = pastSnap.docs.map((d) => d.data()).filter((d) => d.type === 'check_in');
    return { month: key, timezone: tz, ...shape.summarize(rows, { now, timezone: tz, pastYearCheckIns }) };
  }
}

const isoOf = (value) => {
  if (!value) return null;
  if (typeof value.toDate === 'function') return value.toDate().toISOString();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

const validZone = (tz) => {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch (e) { return 'UTC'; }
};

module.exports = new OwnActivityService();
