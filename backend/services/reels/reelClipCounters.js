// backend/services/reels/reelClipCounters.js
//
// Watch counts for the shared Reels clips (`reelClips/{id}.stats`). Everybody
// watches the same few hundred clips, so adding to a clip's record on every
// person's watch batch means many writes a second to one record, which the
// database slows down and then refuses (capacity audit, 2026-12-16). Instead
// each server copy adds the counts up in memory and writes one total per clip
// every few seconds, and once more when the copy is shut down.
//
// A copy that dies without warning loses at most a few seconds of counts.
// The watch batches themselves are written at once and kept for good
// (reelEvents), so the counters can always be rebuilt from them.
const { getFirestore, FieldValue } = require('../../config/firebase');

const FLUSH_MS = 15 * 1000;
const AT_ONCE = 50;
let pending = new Map();   // videoId → { stat: amount }
let lastFlush = Date.now();
let timer = null;

/** Adds a batch's per-clip amounts to the running totals. */
function add(clipDeltas, now = Date.now()) {
  for (const [videoId, deltas] of clipDeltas) {
    const row = pending.get(videoId) || {};
    for (const [stat, amount] of Object.entries(deltas)) if (amount) row[stat] = (row[stat] || 0) + amount;
    if (Object.keys(row).length) pending.set(videoId, row);
  }
  if (!timer) {
    // Runs when the copy next has work; the SIGTERM flush covers a quiet one
    timer = setInterval(() => { flush().catch(() => {}); }, FLUSH_MS);
    if (timer.unref) timer.unref();
  }
  if (now - lastFlush >= FLUSH_MS) return flush(now);
  return Promise.resolve(0);
}

/** Writes the totals so far: one write per clip, however many people watched. */
async function flush(now = Date.now()) {
  lastFlush = now;
  if (!pending.size) return 0;
  const rows = [...pending.entries()];
  pending = new Map();
  const db = getFirestore();
  const requeue = ([videoId, deltas]) => {
    const row = pending.get(videoId) || {};
    for (const [stat, amount] of Object.entries(deltas)) row[stat] = (row[stat] || 0) + amount;
    pending.set(videoId, row);
  };
  for (let i = 0; i < rows.length; i += AT_ONCE) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.all(rows.slice(i, i + AT_ONCE).map(async (row) => {
      const [videoId, deltas] = row;
      const inc = {};
      for (const [stat, amount] of Object.entries(deltas)) inc[`stats.${stat}`] = FieldValue.increment(amount);
      try {
        // update, not set: a key that names no clip must not create a record
        await db.collection('reelClips').doc(videoId).update(inc);
      } catch (error) {
        if (error.code === 5 || /not.?found|no document to update/i.test(error.message || '')) return;
        console.warn(`⚠️ [reels] counters: ${error.message}`);
        requeue(row); // keep it for the next try
      }
    }));
  }
  return rows.length;
}

module.exports = { add, flush, FLUSH_MS, _pending: () => pending, _reset: () => { pending = new Map(); lastFlush = Date.now(); } };
