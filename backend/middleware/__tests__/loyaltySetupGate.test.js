// Loyalty setup (offers, announcements, earn rate, register card, codes)
// opens during a store widget's free 90 days; the rest of Business doesn't
// (Wes, 2026-11-30: "unlock it during those 3 months").
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));

const { requireLoyaltySetup, requireOwnerPremium } = require('../ownerPremium');

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
const run = async (gate, venue) => {
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  let passed = false;
  await gate({ user: { uid: 'owner' }, params: { venueId: venue.venueId }, venue }, res, () => { passed = true; });
  return passed ? 'next' : res.statusCode;
};

beforeEach(async () => {
  mockDb.rows('users').clear();
  await mockDb.collection('users').doc('owner').set({ displayName: 'Free owner' });
});

test('a widget in its 90 days opens loyalty setup but not the rest of Business', async () => {
  const venue = { venueId: 'v1', ownerUserId: 'owner', storeWidget: { enabled: true, slug: 'k', createdAt: daysAgo(5) } };
  expect(await run(requireLoyaltySetup, venue)).toBe('next');
  expect(await run(requireOwnerPremium, venue)).toBe(403);
});

test('after 90 days, off, or no widget: loyalty setup needs Business again', async () => {
  for (const storeWidget of [{ enabled: true, slug: 'k', createdAt: daysAgo(91) }, { enabled: false, slug: 'k', createdAt: daysAgo(5) }, undefined]) {
    expect(await run(requireLoyaltySetup, { venueId: 'v2', ownerUserId: 'owner', storeWidget })).toBe(403);
  }
});
