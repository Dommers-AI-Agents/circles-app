// services/waitlistPresence.js
//
// Only someone at the store joins its line (Wes, 2026-12-04: "I don't
// envision anyone should be able to join the line without scanning the store
// window or register sticker. Otherwise they would be able to join the line
// without being at the store").
//
// Proof is a scan of that store's window or register code in the last
// SCAN_WINDOW_MINUTES:
//   * the app and the App Clip: POST /rewards/scan stamps
//     waitlistPresence/{venueId}_{userId} (not when the phone was clearly away);
//   * the web (no app): the store's QR page carries a signed token minted when
//     the QR is opened, good for the same window, for that store only.
// A photographed QR still opens anywhere; the phone's location (the app's fix,
// the clip's Apple check) is what catches that, and a "far" scan stamps nothing.
// The store's host adds walk-ins by name on their own screen, no scan needed.
const jwt = require('jsonwebtoken');
const { getFirestore } = require('../config/firebase');
const { normalizeUserId } = require('./idService');

/** How recent the scan must be (Wes chose a scan-gated line; 60 min was the suggested window) */
const SCAN_WINDOW_MINUTES = 60;
const COLLECTION = 'waitlistPresence';
const WEB_PURPOSE = 'waitlist_presence';

const docId = (venueId, userId) => `${String(venueId)}_${normalizeUserId(userId)}`;

/** A scan of the store's window or register code, from the app or the clip */
async function recordScan(venueId, userId, { now = new Date(), db = getFirestore() } = {}) {
  if (!venueId || !userId) return;
  await db.collection(COLLECTION).doc(docId(venueId, userId)).set({
    venueId: String(venueId), userId: normalizeUserId(userId), scannedAt: now.toISOString()
  });
}

/** Pure: is a scan at `scannedAt` recent enough at `now`? */
const isRecent = (scannedAt, now = new Date()) => {
  const at = Date.parse(scannedAt || '');
  return Number.isFinite(at) && now.getTime() - at <= SCAN_WINDOW_MINUTES * 60000 && at <= now.getTime() + 60000;
};

async function scannedRecently(venueId, userId, { now = new Date(), db = getFirestore() } = {}) {
  if (!venueId || !userId) return false;
  const doc = await db.collection(COLLECTION).doc(docId(venueId, userId)).get();
  return doc.exists && isRecent(doc.data().scannedAt, now);
}

/** The web QR page's proof: this store, opened from its QR, good for the window */
const signWebToken = (venueId) => jwt.sign({ venueId: String(venueId), purpose: WEB_PURPOSE },
  require('../config/secrets').jwtSecret(), { expiresIn: `${SCAN_WINDOW_MINUTES}m` });

const verifyWebToken = (token, venueId) => {
  try {
    const decoded = jwt.verify(String(token || ''), require('../config/secrets').jwtSecret(), { algorithms: ['HS256'] });
    return decoded.purpose === WEB_PURPOSE && String(decoded.venueId) === String(venueId);
  } catch (error) {
    return false;
  }
};

/** What a refusal says (the app, the clip and the web show it as is) */
const scanFirstMessage = (venueName) =>
  `Scan the QR code at ${venueName || 'the store'} to join the line.`;

module.exports = {
  SCAN_WINDOW_MINUTES, COLLECTION, recordScan, scannedRecently, isRecent,
  signWebToken, verifyWebToken, scanFirstMessage
};
