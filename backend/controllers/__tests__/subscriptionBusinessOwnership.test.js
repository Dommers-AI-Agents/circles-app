// POST /api/users/subscription/verify: one App Store Business subscription
// entitles one account (security review 2026-12-18). The rule itself is
// tested in services/__tests__/subscriptionOwnership.test.js; this is the
// handler asking it before it writes, binds a store or announces anything.
const { FakeFirestore, FakeFieldValue } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('firebase-admin', () => ({ firestore: Object.assign(() => mockDb, { FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue }) }));
jest.mock('firebase-admin/firestore', () => ({ FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue }));
jest.mock('../../middleware/firebaseAuth', () => ({ invalidateUserCache: jest.fn() }));
jest.mock('../../services/subscriptionLimitService', () => ({}));
jest.mock('../../services/ownerSubscriptionService', () => ({ isBusinessProduct: (id) => String(id).includes('.business.') }));
const mockAlerts = [];
jest.mock('../../services/notificationService', () => ({ notifyAdminPremiumSignup: async (a) => { mockAlerts.push(a); } }));
const mockMails = [];
jest.mock('../../services/emailService', () => ({
  sendBusinessWelcomeEmail: async (...a) => { mockMails.push(a); }, sendPremiumWelcomeEmail: async () => {}
}));
const mockReceipt = { value: null };
jest.mock('axios', () => ({ post: async () => ({ data: mockReceipt.value }) }));

const controller = require('../subscriptionController');

const BUSINESS = 'com.favcircles.circles.business.subscription.monthly';
const PREMIUM = 'com.favcircles.circles.premium.subscription.monthly';
const inAMonth = () => String(Date.now() + 30 * 86400000);
const lastMonth = () => String(Date.now() - 30 * 86400000);
const entry = (product, tx, expires = inAMonth()) => ({ product_id: product, original_transaction_id: tx, expires_date_ms: expires, purchase_date_ms: String(Date.now()), is_trial_period: 'false', auto_renew_status: '1' });
const receiptOf = (entries, environment = 'Production') => ({ status: 0, environment, latest_receipt_info: entries });
const user = async (id) => (await mockDb.collection('users').doc(id).get()).data();

async function verify(uid, body = {}) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await controller.verifySubscription({ user: { uid }, body: { receipt: 'r', ...body } }, res);
  await new Promise((r) => setImmediate(r));
  return res;
}

const liveOwner = () => ({ email: 'owner@shop.com', ownerOriginalTransactionId: 'b1', ownerSubscriptionStatus: 'active', ownerSubscriptionSource: 'apple',
  ownerSubscriptionExpiryDate: new Date(Date.now() + 20 * 86400000).toISOString(), ownerSubscriptionVenueId: 'v1', ownerSubscriptionEnvironment: 'Production', ownerSubscriptionProductId: BUSINESS });

beforeEach(async () => {
  for (const c of ['users', 'stickerVenues', 'pendingSubscriptions']) mockDb.rows(c).clear();
  mockAlerts.length = 0; mockMails.length = 0;
  await mockDb.collection('stickerVenues').doc('v1').set({ ownerUserId: 'owner', venueName: 'Sal’s' });
  await mockDb.collection('stickerVenues').doc('v2').set({ ownerUserId: 'second', venueName: 'Other' });
  mockReceipt.value = receiptOf([entry(BUSINESS, 'b1')]);
});

test('a second account on the same phone is not switched on: nothing written, bound or announced', async () => {
  await mockDb.collection('users').doc('owner').set(liveOwner());
  await mockDb.collection('users').doc('second').set({ email: 'second@x.com' });
  const res = await verify('second', { venueId: 'v2', productId: BUSINESS });
  expect(res.body).toEqual({ success: true, subscription: {
    scope: 'business', status: 'none', expiryDate: null, autoRenewEnabled: false, productId: null, venueId: null,
    linkedElsewhere: true, linkedEmailHint: 'o•••@shop.com'
  } });
  const second = await user('second');
  expect(second.ownerOriginalTransactionId).toBeUndefined();
  expect(second.ownerSubscriptionStatus).toBeUndefined();
  expect(second.ownerSubscriptionVenueId).toBeUndefined();
  expect(await user('owner')).toMatchObject({ ownerOriginalTransactionId: 'b1', ownerSubscriptionStatus: 'active', ownerSubscriptionVenueId: 'v1' });
  expect(mockAlerts).toHaveLength(0);
  expect(mockMails).toHaveLength(0);
});

test('the owner re-verifying or restoring keeps working, as does a first purchase', async () => {
  await mockDb.collection('users').doc('owner').set(liveOwner());
  const again = await verify('owner', { venueId: 'v1' });
  expect(again.body.subscription).toMatchObject({ scope: 'business', status: 'active', venueId: 'v1' });
  expect(again.body.subscription.linkedElsewhere).toBeUndefined();
  expect((await user('owner')).ownerOriginalTransactionId).toBe('b1');

  await mockDb.collection('users').doc('second').set({ email: 'second@x.com' });
  mockReceipt.value = receiptOf([entry(BUSINESS, 'b2')]);
  const first = await verify('second', { venueId: 'v2' });
  expect(first.body.subscription).toMatchObject({ scope: 'business', status: 'active', venueId: 'v2' });
  expect(await user('second')).toMatchObject({ ownerOriginalTransactionId: 'b2', ownerSubscriptionStatus: 'active', ownerSubscriptionVenueId: 'v2' });
  expect(mockAlerts).toHaveLength(1);
});

test('"move it here" moves Business only when the request is about Business', async () => {
  await mockDb.collection('users').doc('owner').set(liveOwner());
  await mockDb.collection('users').doc('second').set({ email: 'second@x.com' });
  // The Premium prompt's request (its productId is Premium's). The receipt
  // carries both families, whichever expires later: an annual Business next
  // to a monthly Premium, and the other way round
  for (const [businessDays, premiumDays] of [[300, 20], [10, 30]]) {
    mockReceipt.value = receiptOf([entry(BUSINESS, 'b1', String(Date.now() + businessDays * 86400000)), entry(PREMIUM, 'p1', String(Date.now() + premiumDays * 86400000))]);
    await verify('second', { transferSubscription: true, productId: PREMIUM });
    expect((await user('owner')).ownerOriginalTransactionId).toBe('b1');
    expect((await user('owner')).ownerSubscriptionStatus).toBe('active');
    expect((await user('second')).ownerOriginalTransactionId).toBeUndefined();
    expect((await user('second')).appleOriginalTransactionId).toBe('p1');
  }
  // No productId at all: not a Business request either
  mockReceipt.value = receiptOf([entry(BUSINESS, 'b1')]);
  await verify('second', { transferSubscription: true });
  expect((await user('owner')).ownerOriginalTransactionId).toBe('b1');

  // A Business request that asks for it
  const moved = await verify('second', { transferSubscription: true, venueId: 'v2', productId: BUSINESS });
  expect(moved.body.subscription).toMatchObject({ scope: 'business', status: 'active', venueId: 'v2' });
  expect(await user('second')).toMatchObject({ ownerOriginalTransactionId: 'b1', ownerSubscriptionStatus: 'active' });
  const owner = await user('owner');
  expect(owner.ownerOriginalTransactionId).toBeUndefined();
  expect(owner).toMatchObject({ ownerSubscriptionStatus: 'expired', ownerSubscriptionMovedTo: 'second' });
});

test('a holder whose Business lapsed: subscribing again on another account is that account\'s', async () => {
  await mockDb.collection('users').doc('owner').set({ ...liveOwner(), ownerSubscriptionStatus: 'expired', ownerSubscriptionExpiryDate: new Date(Number(lastMonth())).toISOString() });
  await mockDb.collection('users').doc('second').set({ email: 'second@x.com' });
  const res = await verify('second', { venueId: 'v2' });
  expect(res.body.subscription).toMatchObject({ scope: 'business', status: 'active', venueId: 'v2' });
  expect((await user('owner')).ownerOriginalTransactionId).toBeUndefined();
  expect((await user('second')).ownerOriginalTransactionId).toBe('b1');
});

test('sandbox receipts are handled as before (App Review, TestFlight)', async () => {
  await mockDb.collection('users').doc('owner').set({ ...liveOwner(), ownerSubscriptionEnvironment: 'Sandbox' });
  await mockDb.collection('users').doc('second').set({ email: 'review@x.com' });
  mockReceipt.value = receiptOf([entry(BUSINESS, 'b1')], 'Sandbox');
  const res = await verify('second', { venueId: 'v2' });
  expect(res.body.subscription).toMatchObject({ scope: 'business', status: 'active', venueId: 'v2' });
  expect(await user('second')).toMatchObject({ ownerOriginalTransactionId: 'b1', ownerSubscriptionEnvironment: 'Sandbox' });
});

describe('one receipt with both families: "Move it here" moves only the family that was asked about', () => {
  const bothHeld = () => ({ ...liveOwner(), appleOriginalTransactionId: 'p1', subscriptionStatus: 'active',
    subscriptionExpiryDate: new Date(Date.now() + 20 * 86400000).toISOString(), subscriptionEnvironment: 'Production', subscriptionProductId: PREMIUM });
  const older = () => String(Date.now() - 86400000);
  const both = (newest) => receiptOf([
    { ...entry(BUSINESS, 'b1'), purchase_date_ms: newest === 'business' ? String(Date.now()) : older() },
    { ...entry(PREMIUM, 'p1'), purchase_date_ms: newest === 'premium' ? String(Date.now()) : older() }
  ]);
  beforeEach(async () => {
    await mockDb.collection('users').doc('owner').set(bothHeld());
    await mockDb.collection('users').doc('second').set({ email: 'second@x.com' });
  });

  test('a Business move leaves Premium where it was, and the answer is the Business part even when Premium is newest', async () => {
    mockReceipt.value = both('premium');
    const res = await verify('second', { venueId: 'v2', productId: BUSINESS, transferSubscription: true });
    expect(res.body.subscription.scope).toBe('business');
    expect((await user('second')).ownerOriginalTransactionId).toBe('b1');
    expect((await user('second')).appleOriginalTransactionId).toBeUndefined();
    expect((await user('owner')).appleOriginalTransactionId).toBe('p1');
  });

  test('a Premium move leaves Business where it was', async () => {
    mockReceipt.value = both('business');
    const res = await verify('second', { productId: PREMIUM, transferSubscription: true });
    expect(res.body.subscription.scope).not.toBe('business');
    expect((await user('second')).appleOriginalTransactionId).toBe('p1');
    expect((await user('second')).ownerOriginalTransactionId).toBeUndefined();
    expect((await user('owner')).ownerOriginalTransactionId).toBe('b1');
  });

  test('with no product named, nothing moves without the flag and the newest purchase decides the answer, as before', async () => {
    mockReceipt.value = both('business');
    const res = await verify('second', {});
    expect(res.body.subscription.scope).toBe('business');
    expect((await user('second')).ownerOriginalTransactionId).toBeUndefined();
    expect((await user('second')).appleOriginalTransactionId).toBeUndefined();
  });
});
