/**
 * How long one live-updates stream may stay open.
 *
 * A stream holds a request slot and its Firestore listeners for as long as it
 * is open, and the server cannot see a phone leave: iOS suspends the app with
 * the socket still up. Measured 2026-12-09: 88% of streams were held to the
 * platform's 10-minute cut after the phone had gone, for a median 5 seconds
 * of real use.
 *
 * So the server ends each stream itself:
 *  - Builds that say they manage the stream (`X-FC-Stream: 2`: they close it
 *    on background and reconnect after any ending) keep it for LONG_MS.
 *  - Older builds get SHORT_MS, ended as a reset. They reconnect only after
 *    an error, so a reset brings back an app that is still open, and one
 *    that has left stays gone.
 *
 * Each lifetime is spread ±20% so streams opened together (a deploy, a push
 * to everyone) do not all come back in the same second.
 *
 * SSE_STREAM_SECONDS / SSE_LEGACY_STREAM_SECONDS override the two lengths;
 * 0 turns the cut off for that kind.
 */
const LONG_MS = 540 * 1000;   // under Cloud Run's 600 s request cut
const SHORT_MS = 120 * 1000;
const SPREAD = 0.2;

const seconds = (value, fallbackMs) => {
  if (value === undefined || value === null || value === '') return fallbackMs;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n * 1000 : fallbackMs;
};

/** Does this request come from a build that manages its own stream? */
function managesStream(headers = {}) {
  return Number(headers['x-fc-stream']) >= 2;
}

/**
 * @returns {{ ms: number, managed: boolean }} ms 0 = never cut by us
 */
function streamLifetime(headers = {}, env = process.env, random = Math.random) {
  const managed = managesStream(headers);
  const base = managed
    ? seconds(env.SSE_STREAM_SECONDS, LONG_MS)
    : seconds(env.SSE_LEGACY_STREAM_SECONDS, SHORT_MS);
  if (!base) return { ms: 0, managed };
  const spread = 1 - SPREAD + random() * 2 * SPREAD;
  // A managed stream must still end before the platform cuts it
  const ms = managed ? Math.min(Math.round(base * spread), 580 * 1000) : Math.round(base * spread);
  return { ms, managed };
}

module.exports = { streamLifetime, managesStream, LONG_MS, SHORT_MS };
