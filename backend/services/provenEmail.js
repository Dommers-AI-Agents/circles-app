// backend/services/provenEmail.js
//
// "Which address has this account PROVED it owns?", for everything that
// hands out a store because of an email: the venue enrolled by its owner's
// email (getMyVenues, createVenue), a store setup code made for one owner's
// email (scanActionService.isIntendedOwner; security review 2026-12-18).
//
// Whether an address is proved is ONE rule, services/emailProof.isEmailProven
// (an instant App Clip sign-up, a password or a passkey sign-up take any
// address on trust); this file only answers with the address itself, so a
// caller compares a proved address and never a bare `user.email`.
//
// Only the account's own stored address counts; never an email claim from a
// token (middleware/firebaseAuth buildReqUser) and never a phone number:
// phone numbers are typed into the profile (PUT /api/auth/me) and nothing
// verifies them.

const { isEmailProven } = require('./emailProof');

const addressOf = (user) => {
  const email = user && typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
  return email || null;
};

/**
 * The address `user` has PROVED it owns (services/emailProof: a mailed code,
 * or a sign-in provider that verifies), trimmed and lower-cased; null
 * otherwise. Pure. Ask this wherever a refusal has a safe way on (a store
 * setup code: anyone else files a claim a person checks).
 * @param {object} user  a user doc's data, or req.user (same fields)
 */
function provenEmailOf(user) {
  return user && isEmailProven(user) ? addressOf(user) : null;
}

/** Whether `user` has proved it owns `email` (any capitalization). Pure. */
function hasProvenEmail(user, email) {
  const wanted = typeof email === 'string' ? email.trim().toLowerCase() : '';
  return !!wanted && provenEmailOf(user) === wanted;
}

/**
 * The older, weaker rule: the account's address unless it is an instant
 * sign-up that never confirmed it (`emailUnverified`). A passkey or password
 * sign-up passes, though nothing checked its address. Pure.
 *
 * Kept, by name, for the two places the released app gives a real person no
 * other way through: the store enrolled by its owner's email (getMyVenues,
 * createVenue: an owner who signs up with a passkey must still find their
 * store) and "has a real friend joined" (services/referralRules). The app
 * has no "confirm your email" step outside the App Clip, so the strict rule
 * there would turn real owners and real friends away. Tightening these to
 * provenEmailOf is a one-word change once the app can confirm an address.
 */
function confirmedEmailOf(user) {
  return user && user.emailUnverified !== true ? addressOf(user) : null;
}

module.exports = { provenEmailOf, hasProvenEmail, confirmedEmailOf };
