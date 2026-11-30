// POST /api/rewards/redeem-code, pinned: the store widget's redeem shares
// its core (services/redemptionCodeService), so the original handler's
// statuses and bodies must stay exactly as they were.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  getFirestore: () => mockDb,
  getStorage: () => ({ bucket: () => ({}) }),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));
jest.mock('../../services/rewardService', () => ({
  awardPoints: jest.fn(async () => ({ awarded: true })),
  incrementVenueStats: jest.fn(async () => {}),
  getBalance: jest.fn(async () => ({ rewardPoints: 75, venueBalances: [], events: [] })),
  venuePointsFrom: (userData, venueId) => ((userData && userData.rewardPointsByVenue && userData.rewardPointsByVenue[venueId]) || {}).points || 0
}));
jest.mock('../../services/piggyBankService', () => ({ credit: jest.fn(async () => {}) }));

const rewardService = require('../../services/rewardService');
const { redeemCode } = require('../venues/redemptionCodeController');

const put = (col, id, data) => mockDb.collection(col).doc(id).set(data);
const call = async (body) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await redeemCode({ body, user: { uid: 'cust' } }, res);
  return res;
};
const future = new Date(Date.now() + 86400000).toISOString();

beforeEach(async () => {
  for (const name of ['stickerVenues', 'users', 'redemptionCodes']) mockDb.rows(name).clear();
  jest.clearAllMocks();
  await put('users', 'owner', { ownerManuallyVerified: true });
  await put('stickerVenues', 'v1', { venueName: 'KnightATV', ownerUserId: 'owner' });
  await put('redemptionCodes', 'ABCD2345', { venueId: 'v1', points: 50, active: true });
});

test('success: awards, burns the code, answers { awarded, duplicate, balance }', async () => {
  const res = await call({ code: ' abcd2345 ' });
  expect(res.statusCode).toBe(200);
  expect(res.body).toEqual({ success: true, data: { awarded: { points: 50, venueName: 'KnightATV' }, duplicate: false, balance: { rewardPoints: 75, venueBalances: [], events: [] } } });
  expect(mockDb.rows('redemptionCodes').get('ABCD2345')).toMatchObject({ active: false, redeemedBy: 'cust' });
  expect(rewardService.awardPoints).toHaveBeenCalledWith(expect.objectContaining({ userId: 'cust', type: 'code_redemption', points: 50, venueId: 'v1', code: 'ABCD2345', idempotencyKey: 'code:ABCD2345' }));
});

test('a duplicate award reports awarded null', async () => {
  rewardService.awardPoints.mockResolvedValueOnce({ duplicate: true });
  const res = await call({ code: 'ABCD2345' });
  expect(res.body.data).toMatchObject({ awarded: null, duplicate: true });
});

test.each([
  [{}, 400, 'code is required'],
  [{ code: 'NOPE' }, 404, 'Code not found']
])('refusal %j → %i', async (body, status, error) => {
  const res = await call(body);
  expect(res.statusCode).toBe(status);
  expect(res.body).toEqual({ success: false, error });
});

test('used, expired, gone store, paused loyalty', async () => {
  await put('redemptionCodes', 'USED2345', { venueId: 'v1', points: 5, active: false });
  await put('redemptionCodes', 'OLD23456', { venueId: 'v1', points: 5, active: true, expiresAt: '2020-01-01T00:00:00Z' });
  await put('redemptionCodes', 'GONE2345', { venueId: 'vGone', points: 5, active: true, expiresAt: future });
  await put('stickerVenues', 'v2', { venueName: 'Lapsed', ownerUserId: 'lapsed' });
  await put('users', 'lapsed', {});
  await put('redemptionCodes', 'LAPS2345', { venueId: 'v2', points: 5, active: true });
  expect((await call({ code: 'USED2345' })).body).toEqual({ success: false, error: 'This code has already been redeemed' });
  expect((await call({ code: 'OLD23456' })).body).toEqual({ success: false, error: 'This code has expired' });
  expect((await call({ code: 'GONE2345' })).body).toEqual({ success: false, error: 'This code is no longer valid' });
  const paused = await call({ code: 'LAPS2345' });
  expect(paused.statusCode).toBe(400);
  expect(paused.body).toEqual({ success: false, error: 'Loyalty is paused at this business' });
  expect(mockDb.rows('redemptionCodes').get('LAPS2345').active).toBe(true);
});

test('a comped store with no owner is live', async () => {
  await put('stickerVenues', 'v3', { venueName: 'Comped', loyaltyComped: true });
  await put('redemptionCodes', 'COMP2345', { venueId: 'v3', points: 5, active: true });
  expect((await call({ code: 'COMP2345' })).statusCode).toBe(200);
});

test('a code taken between the read and the claim', async () => {
  const realTx = mockDb.runTransaction.bind(mockDb);
  mockDb.runTransaction = async (body) => {
    mockDb.rows('redemptionCodes').get('ABCD2345').active = false;
    return realTx(body);
  };
  try {
    const res = await call({ code: 'ABCD2345' });
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ success: false, error: 'This code has already been redeemed' });
    expect(rewardService.awardPoints).not.toHaveBeenCalled();
  } finally {
    mockDb.runTransaction = realTx;
  }
});

test('an unexpected failure is a 500', async () => {
  rewardService.awardPoints.mockRejectedValueOnce(new Error('boom'));
  const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
  const res = await call({ code: 'ABCD2345' });
  spy.mockRestore();
  expect(res.statusCode).toBe(500);
  expect(res.body).toEqual({ success: false, error: 'Failed to redeem code' });
});
