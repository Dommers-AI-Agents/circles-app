// backend/services/dailyBudget.js
//
// Per-user daily allowances for actions that cost money or reach people who
// never asked to hear from us: user-triggered outbound email (contact
// invites, connection-request emails, postcard emails), paid Google Places
// lookups from check-ins, and new connection requests.
//
// Security audit 2026-10-01: each of those could be looped by one account —
// a script re-sending invites or connection requests mailed strangers from
// our SMTP domain (deliverability for everyone), and fake check-in names
// billed Find Place + Details + Photo per call. The limits sit far above
// what a person does in a day, so normal use never sees them.
//
// One Firestore doc per user, bucket and UTC day —
// dailyBudgets/{bucket}_{uid}_{YYYY-MM-DD} — incremented in a transaction so
// concurrent requests can't both slip under the cap. Old docs are tiny and
// self-describing (bucket/userId/day); nothing reads past today.

const { getFirestore } = require('../config/firebase');

const COLLECTION = 'dailyBudgets';

// name → { env var, default limit, what to do if Firestore itself fails }.
// Email and connection requests fail OPEN (a Firestore blip must not stop a
// person inviting a friend); paid lookups fail CLOSED (skipping enrichment
// only costs a photo, never the check-in).
const BUCKETS = {
  // Sized so an enthusiastic real person never hits them (viral invites), only scripts
  email: { env: 'EMAIL_DAILY_BUDGET', limit: 100, failOpen: true },
  placesLookup: { env: 'PLACES_LOOKUP_DAILY_BUDGET', limit: 30, failOpen: false },
  connectionRequest: { env: 'CONNECTION_REQUEST_DAILY_BUDGET', limit: 200, failOpen: true },
  // Store-owner scans (menu/hours/flyer), counted per VENUE: paid model
  // calls, so fail closed
  venueScan: { env: 'VENUE_SCAN_DAILY_BUDGET', limit: 20, failOpen: false },
  // Order-ahead orders a customer places in a day (a script can't flood a
  // store's counter); fail open so a Firestore blip never blocks lunch
  orderPlace: { env: 'ORDER_PLACE_DAILY_BUDGET', limit: 20, failOpen: true },
  // A web guest (keyed by phone HMAC, services/orders/guestRules): no account, so a tighter day
  // Delivery receipts a customer sends in a day (services/receiptClaims)
  receiptClaim: { env: 'RECEIPT_CLAIM_DAILY_BUDGET', limit: 3, failOpen: true },
  webOrderPlace: { env: 'WEB_ORDER_PLACE_DAILY_BUDGET', limit: 10, failOpen: true },
  // Card checks for orders (services/orders/cardCheckService), per app
  // customer or web guest phone. Fail CLOSED: a loop of free card checks is
  // how stolen cards get tested, and that risks our Stripe account
  orderCardCheck: { env: 'ORDER_CARD_CHECK_DAILY_BUDGET', limit: 8, failOpen: false },
  // Stripe payment intents a customer starts for orders paid online at a
  // store's own Stripe (services/payments/orderPayments.prepareIntent); fail
  // closed for the same card-testing reason
  posPayIntent: { env: 'POS_PAY_INTENT_DAILY_BUDGET', limit: 10, failOpen: false },
  // The same per internet connection, in Firestore so every server copy
  // shares one count (the per-instance rate limiter doesn't): a phone number
  // is the attacker's to change, an IP mostly isn't (security review 2026-12-08)
  posPayIp: { env: 'POS_PAY_IP_DAILY_BUDGET', limit: 60, failOpen: false },
  // Every paid scan one PERSON starts in a day, whatever it's for and
  // whichever store (Wes, 2026-10-23: "a limit on how many scans anyone can
  // do from any place in the app"). Sits on top of venueScan, so a person
  // with several stores can't multiply it. Fail closed: it's paid.
  aiScan: { env: 'AI_SCAN_DAILY_BUDGET', limit: 25, failOpen: false },
  // Web visitor beacons (services/webAnalytics.allowedToday) from one
  // internet connection, keyed by a hash of the address and spent in chunks.
  // Far above a household's or an office's day of browsing our pages; a
  // script posting rows hits it. Fail open: it guards cost, never a page.
  webTrack: { env: 'WEB_TRACK_DAILY_BUDGET', limit: 5000, failOpen: true }
};

const dayKey = (now = new Date()) => now.toISOString().slice(0, 10);

function limitFor(bucket) {
  const spec = BUCKETS[bucket];
  if (!spec) throw new Error(`dailyBudget: unknown bucket ${bucket}`);
  const fromEnv = parseInt(process.env[spec.env], 10);
  return Number.isFinite(fromEnv) && fromEnv >= 0 ? fromEnv : spec.limit;
}

/**
 * Spend `amount` units of a user's allowance for today. All-or-nothing:
 * when the whole amount doesn't fit, nothing is spent.
 * @returns {Promise<{allowed: boolean, used: number, limit: number}>}
 */
async function consume(bucket, userId, amount = 1, { now = new Date() } = {}) {
  const limit = limitFor(bucket);
  if (!userId) return { allowed: false, used: 0, limit };
  const db = getFirestore();
  const day = dayKey(now);
  const ref = db.collection(COLLECTION).doc(`${bucket}_${userId}_${day}`);
  try {
    return await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const used = (snap.exists && snap.data().count) || 0;
      if (used + amount > limit) return { allowed: false, used, limit };
      // expiresAt (a real Date) lets the Firestore TTL policy on dailyBudgets
      // delete yesterday's counters; they're only read for "today"
      tx.set(ref, { bucket, userId, day, count: used + amount, updatedAt: now.toISOString(), expiresAt: new Date(now.getTime() + 2 * 86400000) });
      return { allowed: true, used: used + amount, limit };
    });
  } catch (error) {
    console.error(`⚠️ dailyBudget ${bucket} check failed for ${userId}:`, error.message);
    return { allowed: BUCKETS[bucket].failOpen, used: 0, limit };
  }
}

module.exports = {
  consume,
  limitFor,
  dayKey,
  BUCKETS,
  // Named shorthands so call sites read as what they spend.
  consumeEmail: (userId, amount = 1) => consume('email', userId, amount),
  consumePlacesLookup: (userId) => consume('placesLookup', userId, 1),
  consumeConnectionRequest: (userId) => consume('connectionRequest', userId, 1)
};
