// services/storeTeamWatch.js
//
// A store's owner or manager set by typing an email (the super-user's
// "assign owner", the owner's "add a manager"). The address resolves to
// whichever account holds it, and an account can hold an address it never
// proved (services/emailProof). The person doing this means to, so nothing
// is refused; the security watchdog is told, so a wrong account on a store's
// team is seen (security audit 2026-12-18).
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { isEmailProven } = require('./emailProof');

/**
 * Never throws and never changes the answer. Resolves true when an event
 * was recorded.
 * @param {{req?: object, userId: string, email: string, venueId: string, venueName?: string, role: 'owner'|'manager'}} what
 */
async function noteIfUnprovenTeamEmail({ req = null, userId, email, venueId, venueName = null, role }, { db = getFirestore(), note = require('./securityWatch').note } = {}) {
  try {
    if (!userId) return false;
    const doc = await db.collection(COLLECTIONS.USERS).doc(String(userId)).get();
    if (!doc.exists || isEmailProven(doc.data())) return false;
    note('store_team_unproven_email', {
      req, email,
      detail: { store: `${venueName || ''} (${venueId})`.trim(), account: String(userId), role, accountMade: doc.data().createdAt || null }
    });
    return true;
  } catch (error) {
    console.error('⚠️ Store team email check failed (nothing was refused):', error.message);
    return false;
  }
}

module.exports = { noteIfUnprovenTeamEmail };
