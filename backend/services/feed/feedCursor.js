// backend/services/feed/feedCursor.js
//
// Where the next page of the Activity feed starts (2026-12-18). A row's place
// in the feed is (time, id), newest first — the order Firestore uses for
// `orderBy('timestamp', 'desc')` (ties by document name, same direction). The
// API's timestamps are whole seconds, so a cursor built from them would skip
// rows that share a second with the last card (a check-in and its photo, an
// import burst). This cursor carries the stored time to the nanosecond and the
// id, so nothing is skipped or repeated. Pure.
//
//   "c1:<seconds>.<nanos>:<id>"   exact (what the server hands out)
//   "<ISO time>"                   a phone's fallback (the oldest card's time):
//                                  read the whole second again; the phone drops
//                                  rows it already shows
const PREFIX = 'c1:';

/** A stored Timestamp as { s, n } (or null) */
function timeKey(value) {
  if (!value) return null;
  if (typeof value.seconds === 'number') return { s: value.seconds, n: value.nanoseconds || 0 };
  if (typeof value._seconds === 'number') return { s: value._seconds, n: value._nanoseconds || 0 };
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  if (Number.isNaN(ms)) return null;
  return { s: Math.floor(ms / 1000), n: (ms % 1000) * 1e6 };
}

/** Feed order: negative when a comes first (newer, or same time and larger id) */
function compare(a, b) {
  if (a.s !== b.s) return b.s - a.s;
  if (a.n !== b.n) return b.n - a.n;
  if (a.id === b.id) return 0;
  return a.id < b.id ? 1 : -1;
}

function encode(key) {
  return `${PREFIX}${key.s}.${String(key.n).padStart(9, '0')}:${key.id}`;
}

/** The cursor a phone sent back: { s, n, id } exact, { iso: Date } fallback, or null */
function parse(value) {
  if (!value || typeof value !== 'string') return null;
  if (value.startsWith(PREFIX)) {
    const m = /^c1:(\d+)\.(\d{1,9}):(.+)$/.exec(value);
    if (!m) return null;
    return { s: parseInt(m[1], 10), n: parseInt(m[2].padEnd(9, '0'), 10), id: m[3] };
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : { iso: d };
}

/** Whether a row (its key) comes after the cursor in feed order */
function isAfter(key, cursor) {
  if (!cursor) return true;
  if (cursor.iso) return true; // the query already bounded it; the phone de-duplicates
  return compare(key, cursor) > 0;
}

/** The query bound: rows at or before this time */
function upperBound(cursor) {
  if (!cursor) return null;
  if (cursor.iso) return { inclusive: false, date: new Date(cursor.iso.getTime() + 1000) };
  return { inclusive: true, seconds: cursor.s, nanos: cursor.n };
}

/** A key's time as ISO (ms) */
const isoOf = (key) => new Date(key.s * 1000 + Math.floor(key.n / 1e6)).toISOString();

module.exports = { compare, encode, isAfter, isoOf, parse, timeKey, upperBound };
