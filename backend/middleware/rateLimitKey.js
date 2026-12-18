// backend/middleware/rateLimitKey.js
//
// Who a rate limit counts. Counting by network address alone treats everyone
// on one Wi-Fi (a store, an office, a phone carrier's shared address) as one
// person: a few dozen phones polling for messages reached the 60-a-minute
// message limit between them (capacity audit, 2026-12-16).
//
// A signed-in request is counted per person; anything else per address. The
// person is taken ONLY from a token whose signature checks out: a made-up
// token must not buy a fresh allowance, so an unverified one falls back to
// the address.
const jwt = require('jsonwebtoken');
const { ipKeyGenerator } = require('express-rate-limit');
const { normalizeUserId } = require('../services/idService');
const { clientIp } = require('./trustedClientIp');

/** The signed-in person's id from a verified session token, or null. */
function verifiedUid(req) {
  const header = req.headers && req.headers.authorization;
  if (!header || !header.startsWith('Bearer ') || !process.env.JWT_SECRET) return null;
  try {
    const decoded = jwt.verify(header.slice(7).trim(), process.env.JWT_SECRET, { algorithms: ['HS256'] });
    // A purpose-scoped token is not a session (same rule as middleware/firebaseAuth)
    if (!decoded || decoded.purpose || !decoded.uid) return null;
    return normalizeUserId(decoded.uid);
  } catch (_) {
    return null;
  }
}

// The visitor's own address, also when one of our Workers made the request for
// them (middleware/trustedClientIp): the connector's sign-in page and the
// store sites would otherwise count every visitor as Cloudflare's address.
const addressKey = (req) => `ip:${ipKeyGenerator(clientIp(req))}`;

/** Per person when signed in, per address otherwise. */
function personOrAddressKey(req) {
  if (req.rateLimitKey) return req.rateLimitKey;
  const uid = verifiedUid(req);
  req.rateLimitKey = uid ? `u:${uid}` : addressKey(req);
  return req.rateLimitKey;
}

/**
 * A limit's size: its default, or a whole number from the environment (a
 * load-test copy of the server raises them; production leaves them unset).
 */
function limitFromEnv(name, fallback, env = process.env) {
  const n = Number(env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

module.exports = { verifiedUid, personOrAddressKey, addressKey, limitFromEnv };
