// Orders paid on the store's own Square/Stripe: held at order, charged at
// pickup (or on accept), released otherwise (2026-12-05).
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb, FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue }));
jest.mock('../ownerSubscriptionService', () => ({ isVenueBusinessLive: async () => true }));
const mockPushes = [];
jest.mock('../notifyQuiet', () => ({ sendInBackground: (uid, n) => mockPushes.push({ uid, ...n }) }));
jest.mock('../emailService', () => ({ sendEmail: async () => ({}) }));
const mockAlerts = [];
jest.mock('../adminAlerts', () => ({ alertAdmin: async (a) => { mockAlerts.push(a); return true; } }));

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
    release: async ({ paymentId }) => { mockLedger.get(paymentId).status = 'released'; },
    refund: async ({ paymentId }) => { mockLedger.get(paymentId).status = 'refunded'; }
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
  for (const c of ['orders', 'stickerVenues', 'users', 'dailyBudgets', 'venuePaymentConnections', 'posPaymentIntents']) mockDb.rows(c).clear();
  mockLedger.clear(); mockPushes.length = 0; mockFail.capture = false;
  await mockDb.collection('stickerVenues').doc('v1').set({ name: 'Rhino', ownerUserId: 'owner', storefront: { menu: MENU }, ordering: { enabled: true, leadMinutes: 15 },
    paymentTermsAcceptance: { version: require('../../config/posPaymentTerms').VERSION, userId: 'owner' } });
  await mockDb.collection('users').doc('cust').set({ displayName: 'Ana' });
  await connections.save('v1', { provider: 'square', userId: 'owner', merchantId: 'M', locationId: 'L1', accessToken: 't', refreshToken: 'r', expiresAt: '2099-01-01T00:00:00Z' });
});

const turnOn = async (input = {}) => {
  const venue = { venueId: 'v1', ...(await mockDb.collection('stickerVenues').doc('v1').get()).data() };
  return pos.savePaymentSettings(venue, { mode: 'pos', taxRate: '7.25', ...input }, { isSuperUser: true });
};

test('Wes is alerted when a store turns paying online on, changes it, turns it off and disconnects', async () => {
  mockAlerts.length = 0;
  const flush = () => new Promise((r) => setTimeout(r, 20));
  await turnOn(); await flush();
  await turnOn({ captureOn: 'pickup' }); await flush();
  const venue = () => mockDb.collection('stickerVenues').doc('v1').get().then((d) => ({ venueId: 'v1', ...d.data() }));
  await pos.savePaymentSettings(await venue(), { mode: 'counter' }, { isSuperUser: true }); await flush();
  await pos.disconnect(await venue(), { userId: 'owner', isPrimaryOwner: true }); await flush();
  expect(mockAlerts.map((a) => a.title)).toEqual([
    'Rhino now takes payment online (Square)', 'Rhino changed its online payment settings',
    'Rhino stopped taking payment online', 'Rhino disconnected Square'
  ]);
  expect(mockAlerts.every((a) => a.minIntervalMs === 0)).toBe(true);
});

test('turning it on needs the current terms agreed', async () => {
  await expect(pos.savePaymentSettings({ venueId: 'v1', ordering: {} }, { mode: 'pos' }, { isSuperUser: true })).rejects.toMatchObject({ code: 'terms_required' });
});

test('only the owner or a super-user turns it on, and only with a connected account', async () => {
  const venue = { venueId: 'v1', ordering: {}, paymentTermsAcceptance: { version: require('../../config/posPaymentTerms').VERSION } };
  await expect(pos.savePaymentSettings(venue, { mode: 'pos' }, {})).rejects.toMatchObject({ code: 'pos_connect_not_allowed' });
  await connections.disconnect('v1');
  await expect(pos.savePaymentSettings(venue, { mode: 'pos' }, { isSuperUser: true })).rejects.toMatchObject({ code: 'pos_not_connected' });
});

test('held at order; charged when the store accepts by default', async () => {
  const saved = await turnOn();
  expect(saved).toMatchObject({ mode: 'pos', provider: 'square', captureOn: 'accept', taxRateBps: 725, client: { applicationId: 'app', locationId: 'L1' } });
  const o = await place();
  expect(o.payment).toMatchObject({ status: 'held', subtotal: 1349, tax: 98, tip: 0, total: 1447 });
  expect(o.card).toMatchObject({ brand: 'visa', last4: '1111' });
  expect((await orders.storeAction('v1', o.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 })).payment.status).toBe('charged');
  expect(mockLedger.get(`pay_${o.orderId}`).status).toBe('charged');
  expect((await orders.storeAction('v1', o.orderId, 'picked_up', { actorId: 'owner' })).payment.status).toBe('charged');
});

test('“Ready now” straight from a new order also charges (ready means they took it)', async () => {
  await turnOn();
  const o = await place();
  expect((await orders.storeAction('v1', o.orderId, 'ready', { actorId: 'owner' })).payment.status).toBe('charged');
});

test('the store’s switch: charged at pickup instead', async () => {
  await turnOn({ captureOn: 'pickup' });
  const o = await place();
  expect((await orders.storeAction('v1', o.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 })).payment.status).toBe('held');
  expect((await orders.storeAction('v1', o.orderId, 'picked_up', { actorId: 'owner' })).payment.status).toBe('charged');
});

test('cancelled by the store after accepting (already charged): refunded', async () => {
  await turnOn();
  const o = await place();
  await orders.storeAction('v1', o.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 });
  expect((await orders.storeAction('v1', o.orderId, 'decline', { actorId: 'owner', reason: 'Oven broke' })).payment.status).toBe('refunded');
  expect(mockLedger.get(`pay_${o.orderId}`).status).toBe('refunded');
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
  await turnOn({ captureOn: 'pickup' });
  const o = await place();
  await orders.storeAction('v1', o.orderId, 'ready', { actorId: 'owner' });
  await orders.sweep({ now: new Date(Date.now() + 13 * 3600000) });
  expect(mockLedger.get(`pay_${o.orderId}`).status).toBe('charged');
});

test('a charge that fails at pickup tells the counter to collect in person', async () => {
  await turnOn({ captureOn: 'pickup' });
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

test('a quick decline right after accept waits for the charge instead of racing it', async () => {
  await turnOn();
  const o = await place();
  // Simulate the charge still on its way when the decline arrives
  await mockDb.collection('orders').doc(o.orderId).update({ status: 'accepted', 'payment.status': 'capturing', 'payment.pendingStep': 'capture', 'payment.pendingAction': 'accept', 'payment.pendingSince': new Date().toISOString() });
  await expect(orders.storeAction('v1', o.orderId, 'decline', { actorId: 'owner' })).rejects.toMatchObject({ code: 'payment_busy' });
});

test('the sweep never expires an order the store accepted meanwhile', async () => {
  await turnOn();
  const o = await place();
  await orders.storeAction('v1', o.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 });
  await orders.sweep({ now: new Date(Date.now() + 31 * 60000) });
  const doc = (await mockDb.collection('orders').doc(o.orderId).get()).data();
  expect(doc.status).toBe('accepted');
  expect(doc.payment.status).toBe('charged');
});

test('a payment left mid-step by a restart is finished from the provider by the sweep', async () => {
  await turnOn();
  const o = await place();
  mockLedger.get(`pay_${o.orderId}`).status = 'held';
  const stuck = new Date(Date.now() - 10 * 60000).toISOString();
  await mockDb.collection('orders').doc(o.orderId).update({ status: 'accepted', 'payment.status': 'capturing', 'payment.pendingStep': 'capture', 'payment.pendingAction': 'accept', 'payment.pendingSince': stuck });
  await require('../payments/orderPayments').reconcileStuck();
  expect((await mockDb.collection('orders').doc(o.orderId).get()).data().payment.status).toBe('charged');
});

test('saving prep time keeps online payment on (it used to wipe it)', async () => {
  await turnOn();
  const venue = { venueId: 'v1', ...(await mockDb.collection('stickerVenues').doc('v1').get()).data() };
  await orders.saveSettings(venue, { enabled: true, leadMinutes: 25 });
  const after = (await mockDb.collection('stickerVenues').doc('v1').get()).data().ordering;
  expect(after.leadMinutes).toBe(25);
  expect(after.payment.mode).toBe('pos');
});

test('only a card the bank declined counts toward pausing a store (made-up tokens don’t)', async () => {
  await turnOn();
  const orderPayments = require('../payments/orderPayments');
  const providers = require('../payments/providers');
  const failing = { hold: async () => { const { ServiceError } = require('../../utils/serviceError'); throw new ServiceError(400, 'square_error', 'bad token'); }, clientConfig: () => ({ applicationId: 'app', locationId: 'L1' }) };
  const spy = jest.spyOn(providers, 'adapter').mockReturnValue(failing);
  for (let i = 0; i < 20; i++) await place().catch(() => {});
  expect((await mockDb.collection('stickerVenues').doc('v1').get()).data().ordering.payment.pausedUntil).toBeUndefined();
  spy.mockRestore();
  expect(typeof orderPayments.recordDecline).toBe('function');
});

test('when a charge errors and the provider can’t be asked, the step is left for the sweep (no false “collect at the counter”)', async () => {
  await turnOn();
  const o = await place();
  const providers = require('../payments/providers');
  const real = providers.adapter('square');
  const flaky = { ...real, capture: async () => { throw new Error('timeout'); }, paymentState: async () => { throw new Error('timeout'); } };
  const spy = jest.spyOn(providers, 'adapter').mockReturnValue(flaky);
  const accepted = await orders.storeAction('v1', o.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 });
  expect(accepted.payment.status).toBe('capturing');
  expect(mockPushes.some((p) => /Payment didn’t go through/.test(p.title))).toBe(false);
  spy.mockRestore();
});

test('money never moves on an account other than the one that holds it', async () => {
  await turnOn();
  const o = await place();
  await connections.save('v1', { provider: 'square', userId: 'owner', merchantId: 'SOMEONE_ELSE', locationId: 'L1', accessToken: 't', refreshToken: 'r', expiresAt: '2099-01-01T00:00:00Z' });
  const accepted = await orders.storeAction('v1', o.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 });
  expect(accepted.payment.status).toBe('charge_failed');
  expect(mockLedger.get(`pay_${o.orderId}`).status).toBe('held');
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

describe('Stripe: the payment is made for one order before the card is confirmed', () => {
  test('it goes with exactly one order, from the same customer, at the same total', async () => {
    const providers = require('../payments/providers');
    const orderPayments = require('../payments/orderPayments');
    const stripeLike = {
      clientConfig: () => ({ provider: 'stripe', publishableKey: 'pk', stripeAccount: 'acct_1' }),
      prepare: jest.fn(async ({ amount }) => ({ paymentId: `pi_test${mockLedger.size}abc`, clientSecret: 'secret', publishableKey: 'pk', stripeAccount: 'acct_1', amount })),
      hold: async ({ client }) => { mockLedger.set(client.paymentIntentId, { status: 'held' }); return { paymentId: client.paymentIntentId, card: { brand: 'visa', last4: '4242' } }; },
      capture: async ({ paymentId }) => { mockLedger.get(paymentId).status = 'charged'; },
      release: async ({ paymentId }) => { const r = mockLedger.get(paymentId) || {}; r.status = 'released'; mockLedger.set(paymentId, r); },
      refund: async () => {}
    };
    const spy = jest.spyOn(providers, 'adapter').mockReturnValue(stripeLike);
    await connections.save('v1', { provider: 'stripe', userId: 'owner', merchantId: 'acct_1', accessToken: 'acct_1' });
    const venue = { venueId: 'v1', ...(await mockDb.collection('stickerVenues').doc('v1').get()).data() };
    await pos.savePaymentSettings(venue, { mode: 'pos', taxRate: '7.25' }, { isSuperUser: true });

    const intent = await orders.startPayment({ customerId: 'cust', venueId: 'v1', items: [{ itemId: 'torta', qty: 1 }], pickup: 'asap', tip: { percent: 18 } });
    expect(intent).toMatchObject({ publishableKey: 'pk', stripeAccount: 'acct_1', amount: { subtotal: 1349, tax: 98, tip: 243, total: 1690 } });
    const pay = { client: { paymentIntentId: intent.paymentIntentId }, tip: { percent: 18 } };
    // A different total (the tip changed after paying) is refused
    await expect(place({ pay: { ...pay, tip: { percent: 10 } } })).rejects.toMatchObject({ code: 'amount_changed' });
    // Another customer can't use it
    await mockDb.collection('users').doc('thief').set({ displayName: 'T' });
    await expect(orders.place({ customerId: 'thief', venueId: 'v1', items: [{ itemId: 'torta', qty: 1 }], pickup: 'asap', pay })).rejects.toMatchObject({ code: 'card_required' });
    const o = await place({ pay });
    expect(o.payment).toMatchObject({ provider: 'stripe', status: 'held', total: 1690 });
    // Used once
    await expect(place({ pay })).rejects.toMatchObject({ code: 'payment_used' });
    // Charged on accept like Square
    expect((await orders.storeAction('v1', o.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 })).payment.status).toBe('charged');
    // An intent nobody placed an order with is cancelled after 30 minutes
    const left = await orders.startPayment({ customerId: 'cust', venueId: 'v1', items: [{ itemId: 'torta', qty: 1 }], pickup: 'asap' });
    expect((await orderPayments.sweepIntents({ now: new Date(Date.now() + 31 * 60000) })).payIntentsAbandoned).toBe(1);
    expect(mockLedger.get(left.paymentIntentId).status).toBe('released');
    spy.mockRestore();
  });
});

describe('Square token refresh', () => {
  test('a token close to expiring is refreshed; one that can’t be goes back to the counter and asks the owner to reconnect', async () => {
    const realProviders = jest.requireActual('../payments/providers');
    expect(realProviders.LABELS).toBeDefined();
    const providers = require('../payments/providers');
    const sq = { needsRefresh: (c) => c.expiresAt < '2027', refresh: jest.fn(async () => ({ accessToken: 'new', refreshToken: 'r', expiresAt: '2099-01-01T00:00:00Z' })), clientConfig: () => ({}) };
    const spy = jest.spyOn(providers, 'adapter').mockReturnValue(sq);
    await connections.update('v1', { expiresAt: '2026-12-08T00:00:00Z' });
    const orderPayments = require('../payments/orderPayments');
    expect(await orderPayments.refreshTokens()).toEqual({ refreshed: 1, failed: 0, fine: 0 });
    expect((await connections.credentials('v1')).accessToken).toBe('new');
    expect(await orderPayments.refreshTokens()).toEqual({ refreshed: 0, failed: 0, fine: 1 });

    await turnOn();
    await connections.update('v1', { expiresAt: '2026-12-08T00:00:00Z' });
    // One or two bad days don't drop the store; the third failure in a row does
    sq.refresh.mockRejectedValue(new Error('revoked'));
    expect(await orderPayments.refreshTokens()).toEqual({ refreshed: 0, failed: 1, fine: 0 });
    expect((await connections.get('v1')).status).toBe('connected');
    await orderPayments.refreshTokens();
    expect((await connections.get('v1')).status).toBe('connected');
    await orderPayments.refreshTokens();
    expect((await connections.get('v1')).status).toBe('needs_reconnect');
    expect((await mockDb.collection('stickerVenues').doc('v1').get()).data().ordering.payment.mode).toBe('counter');
    spy.mockRestore();
  });
});
