// Wes, 2026-11-28: a marked test account tries a store's whole punch card from
// a desk — visit points once a minute instead of once a day. Everyone else
// keeps once a day.
let mockUser = {};
const mockDb = {
  collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => mockUser }) }) })
};
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb, FieldValue: { increment: (n) => n, delete: () => null } }));
jest.mock('../storeAutomations', () => ({ applyPendingBonus: () => ({ bonus: 0, consume: false }) }));

const rewardService = require('../rewardService');

const keyFor = async (user) => {
  mockUser = user;
  const keys = [];
  rewardService.awardPoints = async ({ idempotencyKey }) => { keys.push(idempotencyKey); return { awarded: false, duplicate: true }; };
  rewardService.effectiveEarnRate = () => 25;
  await rewardService.awardVenueVisit('u1', { venueId: 'v1', venueName: 'Sal' });
  return keys[0];
};

test('a customer: once a day', async () => {
  expect(await keyFor({ email: 'a@b.com' })).toMatch(/^visit:u1:v1:\d{4}-\d{2}-\d{2}$/);
});

test('a test account without the exemption: once a day', async () => {
  expect(await keyFor({ isTestAccount: true })).toMatch(/^visit:u1:v1:\d{4}-\d{2}-\d{2}$/);
});

test('a marked test account: once a minute', async () => {
  expect(await keyFor({ isTestAccount: true, scanLocationExempt: true })).toMatch(/^visit:u1:v1:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
});
