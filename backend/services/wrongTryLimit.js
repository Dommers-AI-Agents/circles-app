// backend/services/wrongTryLimit.js
//
// A cap on wrong guesses at one thing (an email's password, an assistant
// connect code from one address), shared by every server copy. The sign-in
// limiter (middleware/security authLimiter) counts per address and per
// instance, so nothing stopped guesses at ONE email from many addresses
// (security review 2026-12-18).
//
// The same mechanism as perUserLimit (middleware/security): a counter doc in
// `rateLimits`, bumped in a transaction, with `expiresAt` for the
// collection's TTL policy, a 2-second timeout, and fail OPEN (a database
// problem must never stop a real person signing in). What differs is that
// only WRONG tries are kept:
//
//   take()      before checking the guess: refuses when the window is full,
//               otherwise counts this try. Counting first, in one
//               transaction, is what makes a burst of parallel guesses hit
//               the cap too.
//   clear()     the guess was right and the count starts over (passwords).
//   giveBack()  the guess was right and only this try is taken back (codes:
//               a guesser's own good code must not wipe their wrong ones).
//
// One doc per bucket and key: rateLimits/{bucket}_{hash of key}. The key (an
// email, an address) is stored only as an HMAC, never in clear. The window
// runs from the first counted try; when it has passed the count starts again.

const crypto = require('crypto');

const COLLECTION = 'rateLimits';
const TIMEOUT_MS = 2000;
const MINUTE_MS = 60 * 1000;

const BUCKETS = {
  // Wrong passwords for one email from ONE visitor address
  'login-wrong': { max: 10, windowMs: 15 * MINUTE_MS },
  // ...and for one email from anywhere. Higher on purpose: ten guesses by a
  // stranger must not lock the real person out of their own password
  // (Wes: never make legitimate use harder); forty in 15 minutes from many
  // addresses is a spread-out attack and does.
  'login-wrong-any': { max: 40, windowMs: 15 * MINUTE_MS },
  // Wrong assistant connect codes from one visitor address
  'connect-code-wrong': { max: 10, windowMs: 15 * MINUTE_MS }
};

const ruleFor = (bucket) => {
  const rule = BUCKETS[bucket];
  if (!rule) throw new Error(`wrongTryLimit: unknown bucket ${bucket}`);
  return rule;
};

/** The key as it is stored: an HMAC under the server's secret (plain sha256 without one). */
function keyHash(key, secret = process.env.JWT_SECRET) {
  const value = String(key);
  return secret
    ? crypto.createHmac('sha256', String(secret)).update(`wrong-try:${value}`).digest('hex')
    : crypto.createHash('sha256').update(value).digest('hex');
}

const docId = (bucket, key) => `${bucket}_${keyHash(key)}`;

/** Pure: the tries counted in the window that is running now (0 once it has passed). */
function liveCount(data, nowMs, rule) {
  if (!data) return 0;
  const firstAt = Number(data.firstAt) || 0;
  if (!(firstAt > 0) || nowMs - firstAt >= rule.windowMs) return 0;
  return Number(data.count) > 0 ? Number(data.count) : 0;
}

/**
 * Pure: what one more try does. { allowed, count, retryAfterMs, write }:
 * `write` is the doc to store (null when the try is refused).
 */
function decide(data, nowMs, rule, bucket) {
  const count = liveCount(data, nowMs, rule);
  const firstAt = count > 0 ? Number(data.firstAt) : nowMs;
  if (count >= rule.max) return { allowed: false, count, retryAfterMs: Math.max(1000, firstAt + rule.windowMs - nowMs), write: null };
  return {
    allowed: true,
    count: count + 1,
    retryAfterMs: 0,
    write: { bucket, count: count + 1, firstAt, expiresAt: new Date(firstAt + rule.windowMs + 24 * 60 * MINUTE_MS) }
  };
}

const withTimeout = (promise, ms) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  promise.then(
    (value) => { clearTimeout(timer); resolve(value); },
    (error) => { clearTimeout(timer); reject(error); }
  );
});

const database = (deps) => deps.db || require('../config/firebase').getFirestore();
const empty = (key) => key === undefined || key === null || String(key) === '';

/**
 * Count one try, unless the window is already full.
 * @returns {Promise<{allowed: boolean, count: number, max: number, retryAfterMs: number}>}
 *   `count` includes this try. On a database error: allowed, count 0.
 */
async function take(bucket, key, deps = {}) {
  const rule = ruleFor(bucket);
  const open = { allowed: true, count: 0, max: rule.max, retryAfterMs: 0 };
  if (empty(key)) return open;
  try {
    const db = database(deps);
    const ref = db.collection(COLLECTION).doc(docId(bucket, key));
    const nowMs = (deps.now || Date.now)();
    const result = await withTimeout(db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const decided = decide(snap.exists ? snap.data() : null, nowMs, rule, bucket);
      if (decided.write) tx.set(ref, decided.write);
      return decided;
    }), deps.timeoutMs || TIMEOUT_MS);
    return { allowed: result.allowed, count: result.count, max: rule.max, retryAfterMs: result.retryAfterMs };
  } catch (error) {
    console.warn(`⚠️ wrongTryLimit '${bucket}' failed open: ${error.message}`);
    return open;
  }
}

/** The guess was right: forget the count. Never throws. */
async function clear(bucket, key, deps = {}) {
  ruleFor(bucket);
  if (empty(key)) return;
  try {
    const db = database(deps);
    await withTimeout(db.collection(COLLECTION).doc(docId(bucket, key)).delete(), deps.timeoutMs || TIMEOUT_MS);
  } catch (error) {
    console.warn(`⚠️ wrongTryLimit '${bucket}' clear failed: ${error.message}`);
  }
}

/** The guess was right: take this one try back, keep the wrong ones. Never throws. */
async function giveBack(bucket, key, deps = {}) {
  const rule = ruleFor(bucket);
  if (empty(key)) return;
  try {
    const db = database(deps);
    const ref = db.collection(COLLECTION).doc(docId(bucket, key));
    const nowMs = (deps.now || Date.now)();
    await withTimeout(db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists ? snap.data() : null;
      const count = liveCount(data, nowMs, rule);
      if (count <= 0) return;
      if (count === 1) tx.delete(ref);
      else tx.set(ref, { bucket, count: count - 1, firstAt: Number(data.firstAt), expiresAt: data.expiresAt });
    }), deps.timeoutMs || TIMEOUT_MS);
  } catch (error) {
    console.warn(`⚠️ wrongTryLimit '${bucket}' give-back failed: ${error.message}`);
  }
}

module.exports = { take, clear, giveBack, BUCKETS, COLLECTION, keyHash, liveCount, decide };
