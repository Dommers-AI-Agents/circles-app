// backend/services/workoutActivityLines.js — what a shared workout's feed
// card shows besides its name: the first few exercises with their best set
// (Wes, 2026-12-04, on a workout with no gym photo: "It's just blank blue").
// Rows written before this get the lines at read time from their post.
// Never throws: a failed read leaves the rows as stored.
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');

const MAX_LINES = 5;
const CHUNK = 100;
const clean = (value, max) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * A workout summary → { workoutExercises: [{ name, best, pr }], workoutMore }.
 * Lifts first, in the order they were done, then cardio ("Treadmill", "20
 * min"). `workoutMore` is how many didn't fit. Pure.
 */
function linesFor(summary) {
  const lifts = (Array.isArray(summary && summary.exercises) ? summary.exercises : []).map((e) => ({
    name: clean(e && e.name, 40), best: clean(e && e.bestSet, 24) || null, pr: !!(e && e.isPR)
  }));
  const cardio = (Array.isArray(summary && summary.cardio) ? summary.cardio : []).map((c) => ({
    name: clean(c && c.name, 40), best: c && c.minutes > 0 ? `${Math.round(c.minutes)} min` : (clean(c && c.detail, 24) || null), pr: false
  }));
  const all = [...lifts, ...cardio].filter((line) => line.name);
  return { workoutExercises: all.slice(0, MAX_LINES), workoutMore: Math.max(0, all.length - MAX_LINES) };
}

/** What may be stored on a row: the same shape, trimmed, or nothing. Pure. */
function storedLines(metadata) {
  const lines = (Array.isArray(metadata && metadata.workoutExercises) ? metadata.workoutExercises : [])
    .map((l) => ({ name: clean(l && l.name, 40), best: clean(l && l.best, 24) || null, pr: !!(l && l.pr) }))
    .filter((l) => l.name).slice(0, MAX_LINES);
  const more = Number(metadata && metadata.workoutMore);
  return {
    workoutExercises: lines.length ? lines : null,
    workoutMore: lines.length && Number.isFinite(more) && more > 0 ? Math.min(99, Math.round(more)) : 0
  };
}

const wantsLines = (row) => !!row && row.type === 'workout_shared' && !!(row.metadata && row.metadata.workoutPostId)
  && !(Array.isArray(row.metadata.workoutExercises) && row.metadata.workoutExercises.length);

/** A row with its post's lines laid in. Pure. */
function withLines(row, postsById) {
  if (!wantsLines(row)) return row;
  const post = postsById.get(String(row.metadata.workoutPostId));
  if (!post || !post.summary) return row;
  const lines = linesFor(post.summary);
  if (!lines.workoutExercises.length) return row;
  return { ...row, metadata: { ...row.metadata, ...lines } };
}

/** The rows with older shared workouts' exercises filled in (one batched read). */
async function fillWorkouts(rows) {
  const wanting = (rows || []).filter(wantsLines);
  if (wanting.length === 0) return rows || [];
  const postsById = new Map();
  try {
    const db = getFirestore();
    const ids = [...new Set(wanting.map((row) => String(row.metadata.workoutPostId)))];
    for (let i = 0; i < ids.length; i += CHUNK) {
      const slice = ids.slice(i, i + CHUNK);
      const docs = await db.getAll(...slice.map((id) => db.collection(COLLECTIONS.WORKOUT_POSTS).doc(id)));
      docs.forEach((doc, index) => { if (doc && doc.exists) postsById.set(slice[index], doc.data()); });
    }
  } catch (error) {
    console.error('[activity] workout fill failed:', error.message);
    return rows;
  }
  return rows.map((row) => withLines(row, postsById));
}

module.exports = { MAX_LINES, linesFor, storedLines, wantsLines, withLines, fillWorkouts };
