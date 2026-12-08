// Events from stores' own Stripe accounts (security review 2026-12-08).
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));
const mockAlerts = [];
jest.mock('../adminAlerts', () => ({ alertAdmin: async (a) => { mockAlerts.push(a); return true; } }));
const mockCancel = jest.fn(async () => ({}));
jest.mock('stripe', () => () => ({ paymentIntents: { cancel: mockCancel } }));
process.env.POS_TOKEN_KEY = Buffer.alloc(32, 8).toString('base64');
const events = require('../payments/stripeConnectEvents');
const connections = require('../payments/connections');

const failed = (id, account = 'acct_store') => ({ type: 'payment_intent.payment_failed', account, data: { object: { id, metadata: { kind: 'order_pos_payment', venueId: 'v1' }, last_payment_error: { code: 'card_declined', decline_code: 'generic_decline' } } } });
const made = (id) => mockDb.collection('posPaymentIntents').doc(id).set({ venueId: 'v1', status: 'started' });

beforeEach(async () => {
  for (const c of ['posPaymentIntents', 'posPaymentGuard', 'stickerVenues', 'venuePaymentConnections']) mockDb.rows(c).clear();
  mockCancel.mockClear(); mockAlerts.length = 0;
  await mockDb.collection('stickerVenues').doc('v1').set({ name: 'Rhino', ordering: { payment: { mode: 'pos', provider: 'stripe' } } });
  await connections.save('v1', { provider: 'stripe', userId: 'o', merchantId: 'acct_store', accessToken: 'acct_store' });
});

test('three failed cards on one payment cancel it on the store’s account', async () => {
  await made('pi_A');
  await events.handle(failed('pi_A'));
  await events.handle(failed('pi_A'));
  expect(mockCancel).not.toHaveBeenCalled();
  await events.handle(failed('pi_A'));
  expect(mockCancel).toHaveBeenCalledWith('pi_A', {}, { stripeAccount: 'acct_store' });
});

test('another store’s account can’t fake declines for this store; made-up intents are ignored', async () => {
  await made('pi_X');
  for (let i = 0; i < 20; i++) await events.handle(failed('pi_X', 'acct_attacker'));
  for (let i = 0; i < 20; i++) await events.handle(failed(`pi_unknown_${i}`));
  expect((await mockDb.collection('stickerVenues').doc('v1').get()).data().ordering.payment.pausedUntil).toBeUndefined();
  expect(mockCancel).not.toHaveBeenCalled();
});

test('a burst of declines at one store pauses its online payments for 30 minutes, then they come back', async () => {
  for (let i = 0; i < 15; i++) { await made(`pi_${i}`); await events.handle(failed(`pi_${i}`)); }
  await new Promise((r) => setTimeout(r, 30));
  const venue = { venueId: 'v1', ...(await mockDb.collection('stickerVenues').doc('v1').get()).data() };
  const rules = require('../payments/paymentRules');
  venue.ordering.payment.client = { provider: 'stripe' };
  expect(venue.ordering.payment.pausedUntil).toBeDefined();
  expect(rules.paymentFor(venue, { posMode: 'on' })).toBeNull();
  expect(rules.paymentFor(venue, { posMode: 'on', now: new Date(Date.now() + 31 * 60000) })).not.toBeNull();
  expect(mockAlerts.map((a) => a.title)).toContain('Rhino\u2019s online payments were paused'.replace('\u2019', "'"));
});

test('a store that disconnects us in its Stripe Dashboard goes back to the counter', async () => {
  await events.handle({ type: 'account.application.deauthorized', account: 'acct_store', data: { object: {} } });
  expect((await connections.get('v1')).status).toBe('disconnected');
  expect((await mockDb.collection('stickerVenues').doc('v1').get()).data().ordering.payment.mode).toBe('counter');
});

test('other events are ignored', async () => {
  expect(await events.handle({ type: 'charge.succeeded', data: { object: {} } })).toEqual({ ignored: true });
});
