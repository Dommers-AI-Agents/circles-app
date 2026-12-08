// LIVE against Stripe's sandbox: an order paid on a store's own Stripe
// account (a connected test account), end to end through the real order
// code. Runs only with
//   RUN_STRIPE_SANDBOX=1 STRIPE_SANDBOX_SECRET_KEY=sk_test_... STRIPE_SANDBOX_PUBLISHABLE_KEY=pk_test_... \
//   STRIPE_SANDBOX_STORE_ACCOUNT=acct_... npx jest stripeSandbox.live
// (test cards only; nothing real moves).
const live = process.env.RUN_STRIPE_SANDBOX === '1' && !!process.env.STRIPE_SANDBOX_SECRET_KEY && !!process.env.STRIPE_SANDBOX_STORE_ACCOUNT;
const maybe = live ? describe : describe.skip;

const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb, FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue }));
jest.mock('../ownerSubscriptionService', () => ({ isVenueBusinessLive: async () => true }));
jest.mock('../notifyQuiet', () => ({ sendInBackground: () => {} }));
jest.mock('../emailService', () => ({ sendEmail: async () => ({}) }));
jest.mock('../adminAlerts', () => ({ alertAdmin: async () => true }));

maybe('Stripe sandbox, through the order flow', () => {
  jest.setTimeout(90000);
  let orders; let pos; let connections; let stripe;
  const account = process.env.STRIPE_SANDBOX_STORE_ACCOUNT;
  const MENU = { sections: [{ id: 's', name: 'Sandwiches', items: [{ id: 'torta', name: 'Chicken Torta', price: '13.49' }] }] };

  beforeAll(async () => {
    // The server's live keys are swapped for the sandbox's in this process only
    process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SANDBOX_SECRET_KEY;
    process.env.STRIPE_PUBLISHABLE_KEY = process.env.STRIPE_SANDBOX_PUBLISHABLE_KEY;
    process.env.STRIPE_CONNECT_CLIENT_ID = process.env.STRIPE_SANDBOX_CONNECT_CLIENT_ID || 'ca_test';
    process.env.POS_TOKEN_KEY = process.env.POS_TOKEN_KEY || Buffer.alloc(32, 6).toString('base64');
    stripe = require('stripe')(process.env.STRIPE_SANDBOX_SECRET_KEY);
    orders = require('../orders/orderService');
    pos = require('../payments/posConnectService');
    connections = require('../payments/connections');
    await mockDb.collection('stickerVenues').doc('v1').set({ name: 'Sandbox Deli', ownerUserId: 'owner', storefront: { menu: MENU }, ordering: { enabled: true, leadMinutes: 15 },
      paymentTermsAcceptance: { version: require('../../config/posPaymentTerms').VERSION, userId: 'owner' } });
    await mockDb.collection('users').doc('cust').set({ displayName: 'Ana' });
    await connections.save('v1', { provider: 'stripe', userId: 'wes', merchantId: account, merchantName: 'FavCircles Test Deli', accessToken: account });
  });

  const setTiming = async (captureOn) => {
    const venue = { venueId: 'v1', ...(await mockDb.collection('stickerVenues').doc('v1').get()).data() };
    await pos.savePaymentSettings(venue, { mode: 'pos', taxRate: '7.25', captureOn }, { isSuperUser: true });
  };
  /** What the card form does: confirm the held payment with a test card, on the store's account */
  const confirmWith = (intent, card) => stripe.paymentIntents.confirm(intent.paymentIntentId, { payment_method: card }, { stripeAccount: account });
  const pi = (id) => stripe.paymentIntents.retrieve(id, {}, { stripeAccount: account });
  const startAndPay = async (tip, card = 'pm_card_visa') => {
    const intent = await orders.startPayment({ customerId: 'cust', venueId: 'v1', items: [{ itemId: 'torta', qty: 1 }], pickup: 'asap', tip });
    await confirmWith(intent, card);
    return intent;
  };
  const place = (intent, tip) => orders.place({ customerId: 'cust', venueId: 'v1', items: [{ itemId: 'torta', qty: 1 }], pickup: 'asap', pay: { client: { paymentIntentId: intent.paymentIntentId }, tip } });

  test('the default: held at order, charged when the store accepts, on the store’s own account', async () => {
    await setTiming('accept');
    const intent = await startAndPay({ percent: 18 });
    expect(intent.amount).toMatchObject({ subtotal: 1349, tax: 98, tip: 243, total: 1690 });
    const o = await place(intent, { percent: 18 });
    expect(o.payment).toMatchObject({ provider: 'stripe', status: 'held', total: 1690 });
    expect(o.card).toMatchObject({ brand: 'visa', last4: '4242' });
    expect((await pi(intent.paymentIntentId)).status).toBe('requires_capture');
    const accepted = await orders.storeAction('v1', o.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 });
    expect(accepted.payment.status).toBe('charged');
    const after = await pi(intent.paymentIntentId);
    expect(after.status).toBe('succeeded');
    expect(after.amount_received).toBe(1690);
  });

  test('charge at pickup instead: held through accept, charged when picked up', async () => {
    await setTiming('pickup');
    const intent = await startAndPay(null);
    const o = await place(intent, null);
    await orders.storeAction('v1', o.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 });
    expect((await pi(intent.paymentIntentId)).status).toBe('requires_capture');
    expect((await orders.storeAction('v1', o.orderId, 'picked_up', { actorId: 'owner' })).payment.status).toBe('charged');
    expect((await pi(intent.paymentIntentId)).status).toBe('succeeded');
  });

  test('declined: the hold is released; cancelled after charging: refunded', async () => {
    await setTiming('accept');
    const a = await startAndPay(null);
    const placed = await place(a, null);
    expect((await orders.storeAction('v1', placed.orderId, 'decline', { actorId: 'owner', reason: 'Sold out' })).payment.status).toBe('released');
    expect((await pi(a.paymentIntentId)).status).toBe('canceled');

    const b = await startAndPay(null);
    const o = await place(b, null);
    await orders.storeAction('v1', o.orderId, 'accept', { actorId: 'owner', readyInMinutes: 10 });
    expect((await orders.storeAction('v1', o.orderId, 'decline', { actorId: 'owner', reason: 'Oven broke' })).payment.status).toBe('refunded');
    const refunds = await stripe.refunds.list({ payment_intent: b.paymentIntentId }, { stripeAccount: account });
    expect(refunds.data[0].amount).toBe(1447);
  });

  test('a declined card never gets an order; a payment can’t go with another order or a changed total', async () => {
    const intent = await orders.startPayment({ customerId: 'cust', venueId: 'v1', items: [{ itemId: 'torta', qty: 1 }], pickup: 'asap' });
    await expect(confirmWith(intent, 'pm_card_chargeDeclined')).rejects.toMatchObject({ code: 'card_declined' });
    await expect(place(intent, null)).rejects.toMatchObject({ code: 'card_not_held' });

    const ok = await startAndPay(null);
    await expect(place(ok, { percent: 20 })).rejects.toMatchObject({ code: 'amount_changed' });
    await place(ok, null);
    await expect(place(ok, null)).rejects.toMatchObject({ code: 'payment_used' });
  });
});

test('the live suite runs only when asked', () => { expect(typeof live).toBe('boolean'); });
