// backend/services/sandboxEntitlementWatch.js
//
// A Sandbox (test-store) App Store purchase is applied to a real account:
// App Review and TestFlight need that, so nothing here blocks it. It also
// means anyone with a test Apple ID gets Premium or Business free, so each
// time one GRANTS or EXTENDS an entitlement the security watchdog gets a row
// (kind sandbox_entitlement; security review 2026-12-18). Our own hidden test
// accounts are skipped: that is what they are for.
const { isHiddenAccount } = require('./hiddenAccounts');

const ON = ['active', 'trial'];
const ms = (value) => {
  if (value === undefined || value === null || value === '') return 0;
  const n = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Pure: does what was just written grant or extend a paid entitlement?
 * @param {{status, expiry, transactionId}} after   what the account holds now
 * @param {{status, expiry, transactionId}} before  what it held
 * A routine re-check (same purchase, still on, same expiry) is neither.
 */
function grantsOrExtends(after = {}, before = {}) {
  if (!ON.includes(after.status)) return false;
  if (!ON.includes(before.status)) return true;
  if (after.transactionId && after.transactionId !== before.transactionId) return true;
  return ms(after.expiry) > ms(before.expiry);
}

/**
 * Record it, when it is a Sandbox purchase on an account that is not one of
 * our hidden test accounts. Never throws.
 * @param {object} what  { req?, userId, user (the account's data before the
 *   write), family: 'premium'|'business', productId, environment, via:
 *   'receipt'|'webhook', after, before, grantOnly? (renewals are not noted) }
 * @returns {boolean} whether a row was noted
 */
function noteSandboxEntitlement(what = {}, deps = {}) {
  try {
    const { req = null, userId, user, family, productId, environment, via = 'receipt', after, before, grantOnly = false } = what;
    if (environment !== 'Sandbox' || !userId) return false;
    if (grantOnly ? !(ON.includes((after || {}).status) && !ON.includes((before || {}).status)) : !grantsOrExtends(after, before)) return false;
    if (isHiddenAccount(user || {})) return false;
    const note = deps.note || require('./securityWatch').note;
    note('sandbox_entitlement', {
      req, uid: userId, email: (user && user.email) || null,
      detail: {
        family, product: productId || null, via,
        status: after.status, expires: ms(after.expiry) ? new Date(ms(after.expiry)).toISOString() : null,
        hiddenTestAccount: 'no'
      }
    });
    return true;
  } catch (error) {
    console.error(`[sandbox-entitlement] note failed: ${error.message}`);
    return false;
  }
}

module.exports = { grantsOrExtends, noteSandboxEntitlement };
