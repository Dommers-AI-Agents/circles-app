// services/securityWatch/accountScan.js
//
// The nightly account check (the watchdog's slow half). Events catch an
// attack as it is refused; this finds the state an attack that WORKED leaves
// behind, including from before the holes were closed (2026-12-17 audit):
//
//   A. a password someone else made. An account that signs in with Apple,
//      Google, a code or a passkey, with a password record under a DIFFERENT
//      id that was created after the account and never verified. Our own
//      "set a password" makes the record under the account's own id, so
//      this shape is what "made a password for somebody's address through
//      Firebase's public sign-up, then signed in as them" leaves.
//   B. a store whose owner never proved the email that got them the store.
//
// Each finding is reported once (remembered in systemState/securityWatch).
const { isEmailProven, VERIFYING_PROVIDERS } = require('../emailProof');
const { maskEmail } = require('../../utils/text');
const { isSameUser } = require('../idService');

const SEEN_DOC = 'securityWatch';
const MAX_SEEN = 2000;

/** Pure: is this account's password record one somebody else may have made? */
function foreignPasswordRecord(userId, user = {}, record = null) {
  const linked = user.linkedProviders || {};
  const manual = linked.manual;
  if (!manual || typeof manual !== 'string' || isSameUser(manual, userId)) return null;
  const otherWays = [...VERIFYING_PROVIDERS, 'passkey', 'emailInstant'].filter((p) => !!linked[p]);
  if (otherWays.length === 0) return null; // a plain password account whose doc id differs (old merge)
  if (!record || record.emailVerified === true) return null;
  const madeAt = record.metadata && record.metadata.creationTime ? Date.parse(record.metadata.creationTime) : NaN;
  const accountAt = user.createdAt ? Date.parse(user.createdAt) : NaN;
  if (!(madeAt > accountAt)) return null;
  const lastUsed = record.metadata && record.metadata.lastSignInTime ? record.metadata.lastSignInTime : 'never';
  return `Account ${userId} (${maskEmail(user.email || '')}, signs in with ${otherWays.join(' + ')}) has a password record ${manual} `
    + `made ${new Date(madeAt).toISOString().slice(0, 10)}, after the account (${String(user.createdAt).slice(0, 10)}), never verified, last used ${lastUsed}. `
    + 'If the owner did not set that password, someone else can sign in as them.';
}

/** Pure: a store owner whose email was never proved and whom nobody approved. */
function unprovenStoreOwner(venueId, venue = {}, owner = null, approvedByPerson = false) {
  if (!owner || !venue.ownerUserId) return null;
  if (isEmailProven(owner) || owner.isSuperUser === true) return null;
  // A claim a person approved (the queue, a setup code) is its own proof of who they are
  if (approvedByPerson || venue.ownerManuallyVerified === true) return null;
  return `Store "${venue.name || venue.venueName || venueId}" is owned by account ${venue.ownerUserId} (${maskEmail(owner.email || '')}), `
    + 'who never proved that email and has no approved claim for it.';
}

/** Pure: one Business purchase switched on for more than one account. */
function sharedBusinessPurchase(transactionId, holders = []) {
  const distinct = [...new Set(holders.map(String))];
  if (distinct.length < 2) return null;
  return `One FavCircles Business purchase (${String(transactionId).slice(0, 8)}…) is live on ${distinct.length} accounts: ${distinct.join(', ')}. `
    + 'One purchase covers one account; the others are getting Business free.';
}

/**
 * Runs the checks. deps: db, auth. Returns { findings: string[] (new only), checked: {users, stores} }.
 * Reads the users collection in pages of field-masked docs; Auth records
 * only for the few accounts with a password under another id.
 */
async function scanAccounts({ db, auth, now = Date.now, deadlineMs = 4 * 60 * 1000 }) {
  const { forEachPage } = require('../../utils/firestorePaging');
  const started = now();
  const found = new Map(); // key -> text
  let users = 0;
  const businessHolders = new Map(); // App Store original transaction -> account ids
  await forEachPage(db.collection('users'), async (docs) => {
    for (const doc of docs) {
      users += 1;
      const user = doc.data() || {};
      // C. one Business purchase live on more than one account
      if (user.ownerOriginalTransactionId && !user.mergedInto && ['active', 'trial', 'grace_period'].includes(user.ownerSubscriptionStatus)
        && user.ownerSubscriptionEnvironment !== 'Sandbox') {
        const holders = businessHolders.get(user.ownerOriginalTransactionId) || [];
        holders.push(doc.id);
        businessHolders.set(user.ownerOriginalTransactionId, holders);
      }
      const manual = (user.linkedProviders || {}).manual;
      if (!manual || isSameUser(manual, doc.id) || user.mergedInto) continue;
      const record = await auth.getUser(String(manual)).catch(() => null);
      const text = foreignPasswordRecord(doc.id, user, record);
      if (text) found.set(`pw:${doc.id}:${manual}`, text);
    }
  }, { select: ['email', 'createdAt', 'linkedProviders', 'mergedInto', 'ownerOriginalTransactionId', 'ownerSubscriptionStatus', 'ownerSubscriptionEnvironment'], deadlineMs: Math.max(1000, deadlineMs - (now() - started)), now });

  for (const [transaction, holders] of businessHolders) {
    const text = sharedBusinessPurchase(transaction, holders);
    if (text) found.set(`biz:${transaction}:${[...holders].sort().join(',')}`, text);
  }

  let stores = 0;
  const venues = await db.collection('stickerVenues').select('name', 'venueName', 'ownerUserId', 'ownerManuallyVerified').get();
  for (const doc of venues.docs) {
    const venue = doc.data() || {};
    if (!venue.ownerUserId) continue;
    stores += 1;
    const ownerDoc = await db.collection('users').doc(String(venue.ownerUserId)).get();
    const owner = ownerDoc.exists ? ownerDoc.data() : null;
    if (!owner || unprovenStoreOwner(doc.id, venue, owner, false) === null) continue;
    const claims = await db.collection('venueClaimRequests').where('venueId', '==', doc.id).get();
    const approved = claims.docs.some((c) => c.data().status === 'approved' && isSameUser(c.data().userId, venue.ownerUserId));
    const text = unprovenStoreOwner(doc.id, venue, owner, approved);
    if (text) found.set(`store:${doc.id}:${venue.ownerUserId}`, text);
  }

  const seenRef = db.collection('systemState').doc(SEEN_DOC);
  const seenSnap = await seenRef.get();
  const seen = new Set((seenSnap.exists && seenSnap.data().seen) || []);
  const fresh = [...found.entries()].filter(([key]) => !seen.has(key));
  if (fresh.length) {
    const next = [...seen, ...fresh.map(([key]) => key)].slice(-MAX_SEEN);
    await seenRef.set({ seen: next, updatedAt: new Date(now()).toISOString() }, { merge: true });
  }
  return { findings: fresh.map(([, text]) => text), standing: found.size, checked: { users, stores } };
}

module.exports = { scanAccounts, foreignPasswordRecord, unprovenStoreOwner, sharedBusinessPurchase };
