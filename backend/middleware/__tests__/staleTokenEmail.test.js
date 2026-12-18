// A token whose account is gone must not answer as whoever holds its email
// now (security audit 2026-12-17)
const jwt = require('jsonwebtoken');
let mockByEmail = null;
jest.mock('../../config/firebase', () => ({
  getFirestore: () => ({
    collection: () => ({
      doc: (id) => ({ id, get: async () => ({ id, exists: false }), update: async () => {} }),
      where: () => ({ limit: () => ({ get: async () => ({
        empty: !mockByEmail,
        docs: mockByEmail ? [{ id: mockByEmail.id, exists: true, ref: { id: mockByEmail.id }, data: () => mockByEmail.data }] : []
      }) }) })
    })
  })
}));
jest.mock('../../services/userSearchService', () => ({ healUserSearchFields: () => Promise.resolve() }));
process.env.JWT_SECRET = 'test-secret';
const { protect } = require('../firebaseAuth');

const run = async (claims) => {
  const token = jwt.sign(claims, 'test-secret');
  const req = { method: 'POST', headers: { authorization: `Bearer ${token}` } };
  let status = 200; let nextCalled = false;
  const res = { status(s) { status = s; return this; }, json() { return this; } };
  await protect(req, res, () => { nextCalled = true; });
  return { status, nextCalled, user: req.user };
};

test("a deleted account's token is refused even though its email has a new owner", async () => {
  mockByEmail = { id: 'new-owner', data: { email: 'v@example.com', linkedProviders: { apple: 'sub-1' } } };
  expect(await run({ uid: 'deleted-uid', email: 'v@example.com' })).toMatchObject({ status: 401, nextCalled: false });
});

test('an old spelling of the same account still signs in', async () => {
  mockByEmail = { id: 'doc-1', data: { email: 'v@example.com', linkedProviders: { manual: 'old-uid' } } };
  const out = await run({ uid: 'old-uid', email: 'v@example.com' });
  expect(out.nextCalled).toBe(true);
  expect(out.user.uid).toBe('doc-1');
});

test("the token's email never fills in for an account with none", async () => {
  mockByEmail = { id: 'doc-1', data: { linkedProviders: { manual: 'old-uid' } } };
  // looked up by the typed email, but the account itself has no address
  const out = await run({ uid: 'old-uid', email: 'owner@store.example' });
  expect(out.user.email).toBeUndefined();
});
