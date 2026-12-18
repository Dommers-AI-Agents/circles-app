// Sticker, voucher and loyalty codes come from the system's secure random
// source, not Math.random, whose next values can be worked out from past ones
// (security review 2026-12-18). The formats did not change.
const { FakeFirestore, FakeFieldValue } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb, FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue }));
const crypto = require('crypto');

afterEach(() => jest.restoreAllMocks());

test('store codes: six of A–Z 0–9; voucher codes: four; Math.random is never asked', () => {
  const rewardService = require('../rewardService');
  const mathRandom = jest.spyOn(Math, 'random').mockImplementation(() => { throw new Error('Math.random must not make codes'); });
  const randomInt = jest.spyOn(crypto, 'randomInt');
  const seen = new Set();
  for (let i = 0; i < 300; i += 1) {
    const code = rewardService.randomCode();
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    seen.add(code);
    expect(rewardService.generateVoucherCode()).toMatch(/^[A-Z0-9]{4}$/);
  }
  expect(seen.size).toBeGreaterThan(295);
  expect(mathRandom).not.toHaveBeenCalled();
  expect(randomInt).toHaveBeenCalledTimes(300 * 10);
  expect(randomInt).toHaveBeenCalledWith(36);
});

test('loyalty (redemption) codes: eight characters, no look-alikes (0 O 1 I L)', async () => {
  jest.spyOn(Math, 'random').mockImplementation(() => { throw new Error('Math.random must not make codes'); });
  const randomInt = jest.spyOn(crypto, 'randomInt');
  const { createRedemptionCodes } = require('../../controllers/venues/redemptionCodeController');
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await createRedemptionCodes({ params: { venueId: 'v1' }, venue: { venueId: 'v1', venueName: 'Sal’s' }, user: { uid: 'owner' }, body: { count: 5, points: 10 } }, res);
  expect(res.statusCode).toBeLessThan(300);
  const codes = [...mockDb.rows('redemptionCodes').keys()];
  const made = codes.length ? codes : (res.body && res.body.data && (res.body.data.codes || []).map((c) => c.code || c)) || [];
  expect(made.length).toBe(5);
  for (const code of made) expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
  expect(randomInt).toHaveBeenCalledWith(31);
});
