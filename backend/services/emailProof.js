// services/emailProof.js
//
// Has this account PROVED it owns its email address? Password and passkey
// sign-up take any address on trust, and so does an instant App Clip sign-up
// (marked emailUnverified). Anything that hands out something because of an
// address (a store whose owner email matches, a store setup code made for
// that address) must ask this rule, never compare the email alone
// (security audit 2026-12-17).
const crypto = require('crypto');

// Sign-in providers that only report an address they verified
// (services/socialIdentity.js refuses unverified ones)
const VERIFYING_PROVIDERS = ['apple', 'google', 'firebase', 'linkedin', 'emailCode'];

// Accounts made before this rule existed keep what they had: the app never
// asked them to confirm, and locking long-standing owners out of their own
// stores would be worse than the gap it closes.
const RULE_STARTED_AT = '2026-12-18T00:00:00.000Z';

/** True when the account's email was proved (by a code, or by a provider that verifies). */
function isEmailProven(user = {}) {
  if (!user || !user.email) return false;
  if (user.emailUnverified === true) return false;
  if (user.emailProvenAt) return true;
  const linked = user.linkedProviders || {};
  if (VERIFYING_PROVIDERS.some((provider) => !!linked[provider])) return true;
  return typeof user.createdAt === 'string' && user.createdAt < RULE_STARTED_AT;
}

/**
 * The real owner of the address just claimed an account someone made without
 * proof. Voiding the sessions is not enough: a passkey added to it, or a
 * password set on it, would still open it. Removes every passkey and
 * scrambles any password. Never throws: the claim itself must go through.
 */
async function dropCredentialsMadeWithoutProof({ db, auth }, uid, userData = {}) {
  const dropped = { passkeys: 0, passwords: 0 };
  try {
    const creds = await db.collection('webauthnCredentials').where('userId', '==', uid).get();
    await Promise.all(creds.docs.map((doc) => doc.ref.delete()));
    dropped.passkeys = creds.size;
  } catch (error) {
    console.error('⚠️ Could not remove passkeys from a claimed account:', error.message);
  }
  const authIds = [...new Set([uid, (userData.linkedProviders || {}).manual].filter((id) => typeof id === 'string' && id))];
  for (const id of authIds) {
    try {
      const record = await auth.getUser(id);
      if ((record.providerData || []).some((p) => p.providerId === 'password')) {
        await auth.updateUser(id, { password: crypto.randomBytes(32).toString('base64url') });
        dropped.passwords += 1;
      }
    } catch (error) {
      if (error.code !== 'auth/user-not-found') console.error('⚠️ Could not reset the password of a claimed account:', error.message);
    }
  }
  if (dropped.passkeys || dropped.passwords) {
    console.log(`🔐 Claimed account ${uid}: removed ${dropped.passkeys} passkey(s), reset ${dropped.passwords} password(s) made before proof`);
  }
  return dropped;
}

/**
 * The open hole the watchdog watches (Wes, 2026-12-18: no confirm-email step
 * at sign-up): an account made with a password or passkey for an address
 * nobody proved, and now the address's owner signs in with proof. Whoever
 * made it keeps their password or passkey. Tells the admin; changes nothing.
 * (An instant App Clip sign-up is not this: that one is cleaned up.)
 */
function noteProofOnUnprovenAccount({ req = null, userId, user = {}, provedBy }) {
  if (!user || user.emailUnverified === true || isEmailProven(user)) return false;
  const linked = user.linkedProviders || {};
  const madeWith = ['manual', 'passkey'].filter((key) => !!linked[key]);
  if (madeWith.length === 0) return false;
  require('./securityWatch').note('proof_on_unproven_account', {
    req, uid: userId, email: user.email,
    detail: { accountMade: user.createdAt, madeWith: madeWith.join(' + ').replace('manual', 'password'), provedNowBy: provedBy, lastActive: user.lastActive }
  });
  return true;
}

module.exports = { noteProofOnUnprovenAccount, isEmailProven, dropCredentialsMadeWithoutProof, RULE_STARTED_AT, VERIFYING_PROVIDERS };
