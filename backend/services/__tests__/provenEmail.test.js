// One rule for "this account has proved it owns its email" (security review 2026-12-18)
const { provenEmailOf, hasProvenEmail, confirmedEmailOf } = require('../provenEmail');

// Proved by a mailed code (services/emailProof decides what counts as proof)
const proven = { emailProvenAt: '2026-12-18T12:00:00.000Z', createdAt: '2026-12-18T11:00:00.000Z' };

test('only a proved address counts, in any capitalization', () => {
  expect(provenEmailOf({ ...proven, email: ' Maria@Example.com ' })).toBe('maria@example.com');
  expect(provenEmailOf({ ...proven, email: 'maria@example.com', emailUnverified: false })).toBe('maria@example.com');
  // An instant sign-up that never confirmed, and a new sign-up that only typed the address
  expect(provenEmailOf({ ...proven, email: 'maria@example.com', emailUnverified: true })).toBeNull();
  expect(provenEmailOf({ email: 'maria@example.com', createdAt: '2026-12-18T11:00:00.000Z' })).toBeNull();
  expect(provenEmailOf({})).toBeNull();
  expect(provenEmailOf(null)).toBeNull();
  expect(provenEmailOf({ ...proven, email: 42 })).toBeNull();
});

test('matching an address', () => {
  expect(hasProvenEmail({ ...proven, email: 'Maria@Example.com' }, 'maria@example.com')).toBe(true);
  expect(hasProvenEmail({ ...proven, email: 'maria@example.com', emailUnverified: true }, 'maria@example.com')).toBe(false);
  expect(hasProvenEmail({ ...proven, email: 'other@example.com' }, 'maria@example.com')).toBe(false);
  expect(hasProvenEmail({ ...proven, email: '' }, '')).toBe(false);
  expect(hasProvenEmail({}, undefined)).toBe(false);
});

test('the older rule only turns away an instant sign-up that never confirmed', () => {
  expect(confirmedEmailOf({ email: ' Maria@Example.com ', createdAt: '2026-12-19T00:00:00.000Z', linkedProviders: { passkey: 'u' } })).toBe('maria@example.com');
  expect(confirmedEmailOf({ email: 'maria@example.com', emailUnverified: false })).toBe('maria@example.com');
  expect(confirmedEmailOf({ email: 'maria@example.com', emailUnverified: true })).toBeNull();
  expect(confirmedEmailOf({ emailUnverified: false })).toBeNull();
  expect(confirmedEmailOf(null)).toBeNull();
});
