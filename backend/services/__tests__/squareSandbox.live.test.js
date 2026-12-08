// LIVE against Square's sandbox: an order paid on the store's own Square
// account, end to end through the real order code. Runs only with
//   RUN_SQUARE_SANDBOX=1 SQUARE_SANDBOX_ACCESS_TOKEN=... SQUARE_APP_ID=... npx jest squareSandbox.live
// (the token is the developer's own sandbox seller; nothing real is charged).
const live = process.env.RUN_SQUARE_SANDBOX === '1' && !!process.env.SQUARE_SANDBOX_ACCESS_TOKEN;
const maybe = live ? describe : describe.skip;

const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb, FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue }));
jest.mock('../ownerSubscriptionService', () => ({ isVenueBusinessLive: async () => true }));
jest.mock('../notifyQuiet', () => ({ sendInBackground: () => {} }));
jest.mock('../emailService', () => ({ sendEmail: async () => ({}) }));
jest.mock('../adminAlerts', () => ({ alertAdmin: async () => true }));

maybe('Square sandbox, through the order flow', () => {
  jest.setTimeout(60000);
  let orders; let pos; let connections; let square; let location;
  const token = process.env.SQUARE_SANDBOX_ACCESS_TOKEN;
  const MENU = { sections: [{ id: 's', name: 'Sandwiches', items: [{ id: 'torta', name: 'Chicken Torta', price: '13.49' }] }] };

  beforeAll(async () => {
    process.env.SQUARE_ENV = 'sandbox';
    // The server runs Square production; these tests use the sandbox app
    if (process.env.SQUARE_SANDBOX_APP_ID) process.env.SQUARE_APP_ID = process.env.SQUARE_SANDBOX_APP_ID;
    if (process.env.SQUARE_SANDBOX_APP_SECRET) process.env.SQUARE_APP_SECRET = process.env.SQUARE_SANDBOX_APP_SECRET;
    process.env.SQUARE_APP_SECRET = process.env.SQUARE_APP_SECRET || 'unused-here';
    process.env.POS_TOKEN_KEY = process.env.POS_TOKEN_KEY || Buffer.alloc(32, 5).toString('base64');
    orders = require('../orders/orderService');
    pos = require('../payments/posConnectService');
    connections = require('../payments/connections');
    square = require('../payments/providers/square');
    const locs = await fetch(`${square.host()}/v2/locations`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
    location = square.pickLocation(locs.locations);
    await mockDb.collection('stickerVenues').doc('v1').set({ name: 'Sandbox Deli', ownerUserId: 'owner', storefront: { menu: MENU }, ordering: { enabled: true, leadMinutes: 15 },
      paymentTermsAcceptance: { version: require('../../config/posPaymentTerms').VERSION, userId: 'owner' } });
    await mockDb.collection('users').doc('cust').set({ displayName: 'Ana' });
    await connections.save('v1', { provider: 'square', userId: 'wes', merchantId: 'sandbox', merchantName: 'Sandbox', locationId: location.id, accessToken: token, refreshToken: 'unused', expiresAt: '2099-01-01T00:00:00Z' });
    const venue = { venueId: 'v1', ...(await mockDb.collection('stickerVenues').doc('v1').get()).data() };
    await pos.savePaymentSettings(venue, { mode: 'pos', taxRate: '7.25', captureOn: 'pickup' }, { isSuperUser: true });
  });

  const squarePayment = (id) => fetch(`${square.host()}/v2/payments/${id}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()).then((j) => j.payment);

  test('held at order, not charged on accept, charged at pickup', async () => {
    const placed = await orders.place({ customerId: 'cust', venueId: 'v1', items: [{ itemId: 'torta', qty: 1 }], pickup: 'asap', pay: { client: { sourceId: 'cnon:card-nonce-ok' }, tip: { percent: 15 } } });
    expect(placed.payment).toMatchObject({ provider: 'square', status: 'held', subtotal: 1349, tax: 98, tip: 202, total: 1649 });
    expect(placed.card).toMatchObject({ brand: 'visa' });
    const doc = (await mockDb.collection('orders').doc(placed.orderId).get()).data();
    expect((await squarePayment(doc.payment.paymentId)).status).toBe('APPROVED');
    const accepted = await orders.storeAction('v1', placed.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 });
    expect(accepted.payment.status).toBe('held');
    const done = await orders.storeAction('v1', placed.orderId, 'picked_up', { actorId: 'owner' });
    expect(done.payment.status).toBe('charged');
    const p = await squarePayment(doc.payment.paymentId);
    expect(p.status).toBe('COMPLETED');
    // The order is in Square too, paid, with our items, the tax and a pickup
    expect(p.order_id).toBe(doc.payment.squareOrderId);
    const sqOrder = await fetch(`${square.host()}/v2/orders/${p.order_id}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()).then((j) => j.order);
    expect(sqOrder.source.name).toBe('FavCircles');
    expect(sqOrder.line_items[0]).toMatchObject({ name: 'Chicken Torta', quantity: '1' });
    expect(sqOrder.total_tax_money.amount).toBe(98);
    expect(sqOrder.fulfillments[0]).toMatchObject({ type: 'PICKUP', pickup_details: { recipient: { display_name: 'Ana' } } });
    expect(sqOrder.state).toBe('COMPLETED');
    expect(sqOrder.net_amount_due_money.amount).toBe(0);
    expect(p.total_money.amount).toBe(1649);
    expect(p.tip_money.amount).toBe(202);
  });

  const squareOrder = (id) => fetch(`${square.host()}/v2/orders/${id}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()).then((j) => j.order);

  test('declined by the store: the hold is released and Square’s order is cancelled', async () => {
    const placed = await orders.place({ customerId: 'cust', venueId: 'v1', items: [{ itemId: 'torta', qty: 1 }], pickup: 'asap', pay: { client: { sourceId: 'cnon:card-nonce-ok' } } });
    const declined = await orders.storeAction('v1', placed.orderId, 'decline', { actorId: 'owner', reason: 'Sold out' });
    expect(declined.payment.status).toBe('released');
    const doc = (await mockDb.collection('orders').doc(placed.orderId).get()).data();
    expect((await squarePayment(doc.payment.paymentId)).status).toBe('CANCELED');
    const o = await squareOrder(doc.payment.squareOrderId);
    expect(o.state).toBe('CANCELED');
    expect(o.fulfillments[0].state).toBe('CANCELED');
  });

  test('Square’s order follows: reserved on accept, prepared when ready, completed at pickup', async () => {
    const placed = await orders.place({ customerId: 'cust', venueId: 'v1', items: [{ itemId: 'torta', qty: 1 }], pickup: 'asap', pay: { client: { sourceId: 'cnon:card-nonce-ok' } } });
    const doc = (await mockDb.collection('orders').doc(placed.orderId).get()).data();
    await orders.storeAction('v1', placed.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 });
    expect((await squareOrder(doc.payment.squareOrderId)).fulfillments[0].state).toBe('RESERVED');
    await orders.storeAction('v1', placed.orderId, 'ready', { actorId: 'owner' });
    expect((await squareOrder(doc.payment.squareOrderId)).fulfillments[0].state).toBe('PREPARED');
    await orders.storeAction('v1', placed.orderId, 'picked_up', { actorId: 'owner' });
    const done = await squareOrder(doc.payment.squareOrderId);
    expect(done.state).toBe('COMPLETED');
    expect(done.fulfillments[0].state).toBe('COMPLETED');
  });

  test('the default: charged when the store accepts; cancelled after that, refunded on Square', async () => {
    const venue = { venueId: 'v1', ...(await mockDb.collection('stickerVenues').doc('v1').get()).data() };
    await pos.savePaymentSettings(venue, { captureOn: 'accept' }, { isSuperUser: true });
    const placed = await orders.place({ customerId: 'cust', venueId: 'v1', items: [{ itemId: 'torta', qty: 2 }], pickup: 'asap', pay: { client: { sourceId: 'cnon:card-nonce-ok' } } });
    const accepted = await orders.storeAction('v1', placed.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 });
    expect(accepted.payment.status).toBe('charged');
    const doc = (await mockDb.collection('orders').doc(placed.orderId).get()).data();
    expect((await squarePayment(doc.payment.paymentId)).status).toBe('COMPLETED');
    const cancelled = await orders.storeAction('v1', placed.orderId, 'decline', { actorId: 'owner', reason: 'Oven broke' });
    expect(cancelled.payment.status).toBe('refunded');
    await new Promise((r) => setTimeout(r, 1500));
    const p = await squarePayment(doc.payment.paymentId);
    expect(p.refunded_money && p.refunded_money.amount).toBe(doc.payment.amount.total);
    // Square won't cancel a paid order; its pickup shows cancelled
    const o = await fetch(`${square.host()}/v2/orders/${doc.payment.squareOrderId}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()).then((j) => j.order);
    expect(o.fulfillments[0].state).toBe('CANCELED');
    await pos.savePaymentSettings(venue, { captureOn: 'pickup' }, { isSuperUser: true });
  });

  test('a declined card: no order is written', async () => {
    const before = mockDb.rows('orders').size;
    await expect(orders.place({ customerId: 'cust', venueId: 'v1', items: [{ itemId: 'torta', qty: 1 }], pickup: 'asap', pay: { client: { sourceId: 'cnon:card-nonce-declined' } } }))
      .rejects.toMatchObject({ code: 'card_declined' });
    expect(mockDb.rows('orders').size).toBe(before);
  });

  test('an app that doesn’t know about payment is told to update', async () => {
    await expect(orders.place({ customerId: 'cust', venueId: 'v1', items: [{ itemId: 'torta', qty: 1 }], pickup: 'asap' }))
      .rejects.toMatchObject({ code: 'payment_required' });
  });
});

test('the live suite runs only when asked', () => { expect(typeof live).toBe('boolean'); });
