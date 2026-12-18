// POST /api/users/subscription/verify: a Sandbox (test-store) purchase still
// unlocks Premium and Business exactly as before (App Review, TestFlight);
// each grant or extension on a real account leaves a security-watch row
// (security review 2026-12-18). The rule: services/sandboxEntitlementWatch.
const mockNotes = [];
jest.mock('../../services/securityWatch', () => ({ note: (kind, what) => { mockNotes.push({ kind, ...what }); } }));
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
  mockAlerts.length = 0; mockMails.length = 0; mockNotes.length = 0;
  await mockDb.collection('stickerVenues').doc('v1').set({ ownerUserId: 'owner', venueName: 'Sal’s' });
  await mockDb.collection('stickerVenues').doc('v2').set({ ownerUserId: 'second', venueName: 'Other' });
  mockReceipt.value = receiptOf([entry(BUSINESS, 'b1')]);
});

const sandboxNotes = () => mockNotes.filter((n) => n.kind === 'sandbox_entitlement');

test('a sandbox Business purchase is applied as before, and recorded once', async () => {
  await mockDb.collection('users').doc('second').set({ email: 'second@x.com' });
  mockReceipt.value = receiptOf([entry(BUSINESS, 'sb1')], 'Sandbox');
  const res = await verify('second', { venueId: 'v2' });
  expect(res.body.subscription).toMatchObject({ scope: 'business', status: 'active', venueId: 'v2', productId: BUSINESS });
  expect(await user('second')).toMatchObject({ ownerOriginalTransactionId: 'sb1', ownerSubscriptionStatus: 'active', ownerSubscriptionEnvironment: 'Sandbox' });
  expect(sandboxNotes()).toHaveLength(1);
  expect(sandboxNotes()[0]).toMatchObject({ uid: 'second', email: 'second@x.com', detail: { family: 'business', product: BUSINESS, via: 'receipt', hiddenTestAccount: 'no' } });
  // The app re-checking the same purchase on launch adds nothing
  await verify('second', { venueId: 'v2' });
  expect(sandboxNotes()).toHaveLength(1);
});

test('a sandbox Premium purchase is applied as before, and recorded; a renewal with a later expiry is an extension', async () => {
  await mockDb.collection('users').doc('fan').set({ email: 'fan@x.com' });
  const first = String(Date.now() + 5 * 60000);
  mockReceipt.value = receiptOf([entry(PREMIUM, 'sp1', first)], 'Sandbox');
  const res = await verify('fan');
  expect(res.body.subscription).toMatchObject({ status: 'active', productId: PREMIUM });
  expect(await user('fan')).toMatchObject({ appleOriginalTransactionId: 'sp1', subscriptionStatus: 'active', subscriptionEnvironment: 'Sandbox' });
  expect(sandboxNotes()).toHaveLength(1);
  expect(sandboxNotes()[0]).toMatchObject({ uid: 'fan', detail: { family: 'premium', product: PREMIUM } });
  await verify('fan');
  expect(sandboxNotes()).toHaveLength(1);
  mockReceipt.value = receiptOf([entry(PREMIUM, 'sp1', String(Date.now() + 10 * 60000))], 'Sandbox');
  await verify('fan');
  expect(sandboxNotes()).toHaveLength(2);
});

test('our own hidden test accounts are applied and not recorded', async () => {
  await mockDb.collection('users').doc('tester').set({ email: 'tester1.6.9@favcircles.com' });
  await mockDb.collection('stickerVenues').doc('v3').set({ ownerUserId: 'tester', venueName: 'Test' });
  mockReceipt.value = receiptOf([entry(BUSINESS, 'sb2'), entry(PREMIUM, 'sp2')], 'Sandbox');
  await verify('tester', { venueId: 'v3' });
  expect(await user('tester')).toMatchObject({ ownerSubscriptionStatus: 'active', subscriptionStatus: 'active' });
  expect(sandboxNotes()).toHaveLength(0);
});

test('production purchases, lapsed sandbox receipts, and a sandbox receipt ignored for a paying account leave no row', async () => {
  await mockDb.collection('users').doc('second').set({ email: 'second@x.com' });
  mockReceipt.value = receiptOf([entry(BUSINESS, 'b9'), entry(PREMIUM, 'p9')]);
  await verify('second', { venueId: 'v2' });
  expect(sandboxNotes()).toHaveLength(0);

  await mockDb.collection('users').doc('lapsed').set({ email: 'lapsed@x.com' });
  mockReceipt.value = receiptOf([entry(PREMIUM, 'sp3', lastMonth())], 'Sandbox');
  await verify('lapsed');
  expect(sandboxNotes()).toHaveLength(0);

  await mockDb.collection('users').doc('owner').set(liveOwner());
  mockReceipt.value = receiptOf([entry(BUSINESS, 'sb3')], 'Sandbox');
  const res = await verify('owner', { venueId: 'v1' });
  expect(res.body.subscription.ignored).toBe('sandbox_receipt_for_production_account');
  expect(sandboxNotes()).toHaveLength(0);
});
