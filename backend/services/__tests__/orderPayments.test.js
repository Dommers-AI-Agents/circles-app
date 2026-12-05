// Orders paid on the store's own Square/Stripe: held at order, charged at
// pickup (or on accept), released otherwise (2026-12-05).
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb, FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue }));
jest.mock('../ownerSubscriptionService', () => ({ isVenueBusinessLive: async () => true }));
const mockPushes = [];
jest.mock('../notifyQuiet', () => ({ sendInBackground: (uid, n) => mockPushes.push({ uid, ...n }) }));
jest.mock('../emailService', () => ({ sendEmail: async () => ({}) }));

// A fake provider that records what happened to each payment
const mockLedger = new Map();
const mockFail = { capture: false };
jest.mock('../payments/providers', () => ({
  LABELS: { square: 'Square', stripe: 'Stripe' },
  available: () => [],
  adapter: () => ({
    clientConfig: () => ({ provider: 'square', applicationId: 'app', locationId: 'L1', environment: 'sandbox' }),
    hold: async ({ amount, orderRef }) => { mockLedger.set(`pay_${orderRef}`, { status: 'held', amount: amount.total }); return { paymentId: `pay_${orderRef}`, card: { brand: 'visa', last4: '1111', wallet: null, name: 'Ana' } }; },
    capture: async ({ paymentId }) => { if (mockFail.capture) throw new Error('card expired'); mockLedger.get(paymentId).status = 'charged'; },
    release: async ({ paymentId }) => { mockLedger.get(paymentId).status = 'released'; }
  })
}));

process.env.POS_TOKEN_KEY = Buffer.alloc(32, 4).toString('base64');
const orders = require('../orders/orderService');
const pos = require('../payments/posConnectService');
const connections = require('../payments/connections');

const MENU = { sections: [{ id: 's', name: 'Sandwiches', items: [{ id: 'torta', name: 'Chicken Torta', price: '13.49' }, { id: 'mp', name: 'Catch of the day', price: 'MP' }] }] };
const PAY = { client: { sourceId: 'cnon:ok' } };
const place = (extra = {}) => orders.place({ customerId: 'cust', venueId: 'v1', items: [{ itemId: 'torta', qty: 1 }], pickup: 'asap', pay: PAY, ...extra });

beforeEach(async () => {
  for (const c of ['orders', 'stickerVenues', 'users', 'dailyBudgets', 'venuePaymentConnections']) mockDb.rows(c).clear();
  mockLedger.clear(); mockPushes.length = 0; mockFail.capture = false;
  await mockDb.collection('stickerVenues').doc('v1').set({ name: 'Rhino', ownerUserId: 'owner', storefront: { menu: MENU }, ordering: { enabled: true, leadMinutes: 15 } });
  await mockDb.collection('users').doc('cust').set({ displayName: 'Ana' });
  await connections.save('v1', { provider: 'square', userId: 'owner', merchantId: 'M', locationId: 'L1', accessToken: 't', refreshToken: 'r', expiresAt: '2099-01-01T00:00:00Z' });
});

const turnOn = async (input = {}) => {
  const venue = { venueId: 'v1', ...(await mockDb.collection('stickerVenues').doc('v1').get()).data() };
  return pos.savePaymentSettings(venue, { mode: 'pos', taxRate: '7.25', ...input }, { isSuperUser: true });
};

test('only the owner or a super-user turns it on, and only with a connected account', async () => {
  const venue = { venueId: 'v1', ordering: {} };
  await expect(pos.savePaymentSettings(venue, { mode: 'pos' }, {})).rejects.toMatchObject({ code: 'pos_connect_not_allowed' });
  await connections.disconnect('v1');
  await expect(pos.savePaymentSettings(venue, { mode: 'pos' }, { isSuperUser: true })).rejects.toMatchObject({ code: 'pos_not_connected' });
});

test('held at order; charged at pickup by default; the card check isn’t asked for as well', async () => {
  const saved = await turnOn();
  expect(saved).toMatchObject({ mode: 'pos', provider: 'square', captureOn: 'pickup', taxRateBps: 725, client: { applicationId: 'app', locationId: 'L1' } });
  const o = await place();
  expect(o.payment).toMatchObject({ status: 'held', subtotal: 1349, tax: 98, tip: 0, total: 1447 });
  expect(o.card).toMatchObject({ brand: 'visa', last4: '1111' });
  expect((await orders.storeAction('v1', o.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 })).payment.status).toBe('held');
  expect((await orders.storeAction('v1', o.orderId, 'picked_up', { actorId: 'owner' })).payment.status).toBe('charged');
  expect(mockLedger.get(`pay_${o.orderId}`).status).toBe('charged');
});

test('the store’s switch: charged when it accepts', async () => {
  await turnOn({ captureOn: 'accept' });
  const o = await place();
  expect((await orders.storeAction('v1', o.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 })).payment.status).toBe('charged');
});

test('declined, cancelled or expired: released', async () => {
  await turnOn();
  const a = await place();
  expect((await orders.storeAction('v1', a.orderId, 'decline', { actorId: 'owner' })).payment.status).toBe('released');
  const b = await place();
  expect((await orders.cancel(b.orderId, 'cust')).payment.status).toBe('released');
  const t0 = new Date();
  const c = await place();
  await orders.sweep({ now: new Date(t0.getTime() + 31 * 60000) });
  expect(mockLedger.get(`pay_${c.orderId}`).status).toBe('released');
});

test('a ready order closed by the 12-hour sweep counts as picked up: charged', async () => {
  await turnOn();
  const o = await place();
  await orders.storeAction('v1', o.orderId, 'ready', { actorId: 'owner' });
  await orders.sweep({ now: new Date(Date.now() + 13 * 3600000) });
  expect(mockLedger.get(`pay_${o.orderId}`).status).toBe('charged');
});

test('a charge that fails at pickup tells the counter to collect in person', async () => {
  await turnOn();
  const o = await place();
  await orders.storeAction('v1', o.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 });
  mockFail.capture = true;
  const done = await orders.storeAction('v1', o.orderId, 'picked_up', { actorId: 'owner' });
  expect(done.status).toBe('picked_up');
  expect(done.payment.status).toBe('charge_failed');
  expect(mockPushes.find((p) => p.uid === 'owner' && /Payment didn’t go through/.test(p.title))).toBeTruthy();
});

test('“MP” items can’t be paid ahead; an older app is told to update', async () => {
  await turnOn();
  await expect(place({ items: [{ itemId: 'mp', qty: 1 }] })).rejects.toMatchObject({ code: 'price_at_counter' });
  await expect(place({ pay: null })).rejects.toMatchObject({ code: 'payment_required' });
  expect(mockDb.rows('orders').size).toBe(0);
});

test('no disconnecting while cards are held; afterwards orders go back to the counter', async () => {
  await turnOn();
  const o = await place();
  const venue = () => mockDb.collection('stickerVenues').doc('v1').get().then((d) => ({ venueId: 'v1', ...d.data() }));
  await expect(pos.disconnect(await venue(), { userId: 'owner', isPrimaryOwner: true })).rejects.toMatchObject({ code: 'pos_has_open_payments' });
  await orders.storeAction('v1', o.orderId, 'decline', { actorId: 'owner' });
  await pos.disconnect(await venue(), { userId: 'owner', isPrimaryOwner: true });
  expect((await venue()).ordering.payment.mode).toBe('counter');
  const plain = await orders.place({ customerId: 'cust', venueId: 'v1', items: [{ itemId: 'torta', qty: 1 }], pickup: 'asap' });
  expect(plain.payment).toBeNull();
});
