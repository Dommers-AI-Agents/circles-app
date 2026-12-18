// Security audit 2026-12-18: the "is this you?" hint at sign-in names other
// accounts (same display name, or an alternate email). Their addresses go
// out masked: enough to recognise your own, never the whole of it.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
const mockAuth = {
  async verifyIdToken() { return { uid: 'fb-wes', email: 'wes@example.com', email_verified: true, name: 'Wes Sgroi', firebase: { sign_in_provider: 'google.com' } }; },
  async getUser() { const e = new Error('none'); e.code = 'auth/user-not-found'; throw e; },
  async getUserByEmail() { const e = new Error('none'); e.code = 'auth/user-not-found'; throw e; },
  async updateUser() {}, async createUser() { return {}; }, async deleteUser() {}
};
jest.mock('../../config/firebase', () => ({
  admin: { firestore: { FieldPath: { documentId: () => '__name__' } } },
  getFirestore: () => mockDb,
  getAuth: () => mockAuth,
  getMessaging: () => ({}),
  getStorage: () => ({ bucket: () => ({}) }),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));
jest.mock('../../services/onboardingService', () => ({ completeUserOnboarding: jest.fn(async () => ({})) }));
jest.mock('../../services/signupMonitor', () => ({ recordSignup: jest.fn() }));
jest.mock('../../services/emailService', () => ({ sendEmail: jest.fn(async () => {}), sendWelcomeEmail: jest.fn(async () => {}) }));
jest.mock('../../services/adminAlerts', () => ({ alertAdmin: jest.fn(async () => true) }));

process.env.JWT_SECRET = 'test-secret';
process.env.JWT_EXPIRE = '1h';
const controller = require('../firebaseAuthController');

test('other accounts in the sign-in hint carry a masked email, and every key the app decodes', async () => {
  const users = mockDb.collection('users');
  await users.doc('fb-wes').set({ email: 'wes@example.com', displayName: 'Wes Sgroi', createdAt: '2026-01-01T00:00:00.000Z', linkedProviders: { firebase: 'fb-wes' } });
  await users.doc('namesake').set({ email: 'another.wes@gmail.com', displayName: 'Wes Sgroi' });
  await users.doc('relay').set({ email: 'abc123@privaterelay.appleid.com', displayName: 'Wes Sgroi' });
  await users.doc('alt').set({ email: 'wesley.work@corp.example', displayName: 'W', alternateEmails: ['wes@example.com'] });

  let status = 200; let payload;
  const res = { status(s) { status = s; return this; }, json(p) { payload = p; return this; } };
  await controller.firebaseAuth({ body: { idToken: 'token' }, ip: '127.0.0.1', headers: {}, get: () => undefined }, res, (e) => { throw e; });

  expect(status).toBe(200);
  const hint = payload.duplicateSuggestion;
  expect(hint.suggestedAction).toBe('merge_accounts');
  const byId = Object.fromEntries(hint.duplicateAccounts.map((a) => [a.id, a]));
  expect(byId.namesake).toEqual({ id: 'namesake', email: 'an***@gmail.com', displayName: 'Wes Sgroi', matchType: 'sameName', reason: 'Another account with the same name' });
  // Still recognisable as a relay address (the app labels those)
  expect(byId.relay).toMatchObject({ email: 'ab***@privaterelay.appleid.com', matchType: 'privateRelay' });
  expect(byId.alt).toMatchObject({ email: 'we***@corp.example', matchType: 'alternateEmail' });
  const text = JSON.stringify(hint);
  for (const whole of ['another.wes@gmail.com', 'abc123@privaterelay', 'wesley.work@corp.example']) expect(text).not.toContain(whole);
});
