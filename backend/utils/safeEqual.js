// backend/utils/safeEqual.js
//
// Constant-time comparison of two secrets (a shared key, a signature). A
// plain `===` leaks the secret one character at a time to someone timing the
// answers. crypto.timingSafeEqual throws when the two byte lengths differ,
// and comparing STRING lengths first does not prevent that: "é" is one
// character and two bytes, so a header with a non-ASCII character threw
// inside an async route and took the process down (security review
// 2026-12-18). Both sides are hashed first, so they are always the same
// length and nothing here can throw.
const crypto = require('crypto');

const digest = (value) => crypto.createHash('sha256').update(Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8')).digest();

/** Whether two strings (or Buffers) are the same; false for anything else, empty included. */
function safeEqual(a, b) {
  const ok = (v) => (typeof v === 'string' || Buffer.isBuffer(v)) && v.length > 0;
  if (!ok(a) || !ok(b)) return false;
  return crypto.timingSafeEqual(digest(a), digest(b));
}

module.exports = { safeEqual };
