// "Require a card to order" (2026-12-04): a $0 card check on our Stripe
// account before an order reaches a store that asks for one.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb, FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue }));
jest.mock('../ownerSubscriptionService', () => ({ isVenueBusinessLive: async () => true }));
const mockPushes = [];
jest.mock('../notifyQuiet', () => ({ sendInBackground: (uid, n) => mockPushes.push({ uid, ...n }) }));
jest.mock('../emailService', () => ({ sendEmail: async () => ({}) }));
const mockAlerts = [];
jest.mock('../adminAlerts', () => ({ alertAdmin: async (a) => { mockAlerts.push(a); } }));

// Stripe, in memory: checks are made 'requires_payment_method'; a test
// "confirms" one by setting it to succeeded with a card
const mockIntents = new Map();
let mockSeq = 0;
jest.mock('../stripeClient', () => ({
  isEnabled: () => true,
  publishableKey: () => 'pk_test_x',
  createCardCheck: async ({ venueId, requester, channel }) => {
    mockSeq += 1;
    const si = { id: `seti_test${String(mockSeq).padStart(6, '0')}`, client_secret: `seti_secret_${mockSeq}`, status: 'requires_payment_method', metadata: { kind: 'order_card_check', venueId, requester, channel } };
    mockIntents.set(si.id, si);
    return si;
  },
  getCardCheck: async (id) => mockIntents.get(id),
  cancelSetupIntent: async (id) => { const si = mockIntents.get(id); if (si) si.status = 'canceled'; return si; },
  registerPaymentMethodDomain: async (d) => ({ id: `pmd_${d}` })
}));

process.env.STRIPE_SECRET_KEY = 'sk_test_x';
process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_x';

const rules = require('../orders/cardCheckRules');
const orders = require('../orders/orderService');
const web = require('../orders/webOrderService');
const checks = require('../orders/cardCheckService');

const MENU = { sections: [{ id: 's1', name: 'Sandwiches', items: [{ id: 'torta', name: 'Chicken Torta', price: '13.49' }] }] };
const VENUE = { name: 'Rhino Market', ownerUserId: 'owner', storefront: { menu: MENU }, ordering: { enabled: true, leadMinutes: 15, requireCard: true } };
const CART = [{ itemId: 'torta', qty: 2 }];
const VISA = { id: 'pm_1', billing_details: { name: 'Ana Diaz' }, card: { brand: 'visa', last4: '4242', wallet: { type: 'apple_pay' }, checks: { cvc_check: null, address_postal_code_check: 'pass' } } };

const passes = (id, pm = VISA) => { const si = mockIntents.get(id); si.status = 'succeeded'; si.payment_method = pm; };

beforeEach(async () => {
  for (const c of ['orders', 'stickerVenues', 'users', 'dailyBudgets', 'orderCardChecks', 'orderCardCheckGuard', 'venueSlugs']) mockDb.rows(c).clear();
  mockPushes.length = 0; mockAlerts.length = 0; mockIntents.clear();
  delete process.env.ORDER_CARD_CHECK;
  await mockDb.collection('stickerVenues').doc('v1').set(VENUE);
  await mockDb.collection('users').doc('cust').set({ displayName: 'Ana' });
  await mockDb.collection('users').doc('owner').set({ displayName: 'Rhino', email: 'owner@example.com' });
});

describe('the switch', () => {
  test('off ignores the store setting; test and on honor it; only a super-user turns it on in test', () => {
    expect(rules.requiresCard(VENUE, { mode: 'off' })).toBe(false);
    expect(rules.requiresCard(VENUE, { mode: 'test' })).toBe(true);
    expect(rules.requiresCard(VENUE, { mode: 'on', stripeReady: false })).toBe(false);
    expect(rules.canConfigure({ mode: 'test' })).toBe(false);
    expect(rules.canConfigure({ mode: 'test', isSuperUser: true })).toBe(true);
    expect(rules.canConfigure({ mode: 'on' })).toBe(true);
    expect(rules.canConfigure({ mode: 'off', isSuperUser: true })).toBe(false);
    expect(rules.mode({ ORDER_CARD_CHECK: 'nonsense' })).toBe('test');
  });

  test('an owner can’t turn it on during the test period, a super-user can, and anyone can turn it off', async () => {
    const plain = { ...VENUE, venueId: 'v1', ordering: { enabled: true, leadMinutes: 15 } };
    await expect(orders.saveSettings(plain, { enabled: true, leadMinutes: 15, requireCard: true })).rejects.toMatchObject({ code: 'card_check_unavailable' });
    const on = await orders.saveSettings(plain, { enabled: true, leadMinutes: 15, requireCard: true }, { isSuperUser: true });
    expect(on.requireCard).toBe(true);
    expect(on.cardCheck).toMatchObject({ available: true, on: true, working: true, publishableKey: 'pk_test_x' });
    const off = await orders.saveSettings({ ...plain, ordering: on }, { enabled: true, leadMinutes: 15, requireCard: false });
    expect(off.requireCard).toBe(false);
  });

  test('an older app saving prep time never turns the card off', async () => {
    const saved = await orders.saveSettings({ ...VENUE, venueId: 'v1' }, { enabled: true, leadMinutes: 20 });
    expect(saved.requireCard).toBe(true);
    expect(saved.leadMinutes).toBe(20);
  });
});

describe('app orders', () => {
  test('no card, no order; an older app is told to update', async () => {
    await expect(orders.place({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap' }))
      .rejects.toMatchObject({ code: 'card_required', message: expect.stringContaining('Update FavCircles') });
    expect(mockDb.rows('orders').size).toBe(0);
  });

  test('a passed check goes with exactly one order; the store sees the name and card, never a number', async () => {
    const started = await orders.startCardCheck({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap' });
    expect(started).toMatchObject({ publishableKey: 'pk_test_x', clientSecret: expect.any(String) });
    // Not confirmed yet: refused
    await expect(orders.place({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap', cardCheckId: started.setupIntentId }))
      .rejects.toMatchObject({ code: 'card_not_verified' });
    passes(started.setupIntentId);
    const order = await orders.place({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap', cardCheckId: started.setupIntentId });
    expect(order.card).toEqual({ brand: 'visa', last4: '4242', wallet: 'apple_pay', name: 'Ana Diaz', label: 'Visa ••4242 (Apple Pay)' });
    const teamPush = mockPushes.find((p) => p.uid === 'owner');
    expect(teamPush.body).toContain('Card checked: Visa ••4242 (Apple Pay), Ana Diaz');
    // Used once
    await expect(orders.place({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap', cardCheckId: started.setupIntentId }))
      .rejects.toMatchObject({ code: 'card_check_used' });
  });

  test('a check is for its own customer and store', async () => {
    const started = await orders.startCardCheck({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap' });
    passes(started.setupIntentId);
    await mockDb.collection('users').doc('thief').set({ displayName: 'T' });
    await expect(orders.place({ customerId: 'thief', venueId: 'v1', items: CART, pickup: 'asap', cardCheckId: started.setupIntentId }))
      .rejects.toMatchObject({ code: 'card_check_missing' });
    await expect(orders.place({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap', cardCheckId: 'seti_MadeUpElsewhere1' }))
      .rejects.toMatchObject({ code: 'card_check_missing' });
  });

  test('an old check times out', async () => {
    const t0 = new Date('2026-12-04T12:00:00Z');
    const started = await orders.startCardCheck({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap' }, { now: t0 });
    passes(started.setupIntentId);
    await expect(orders.place({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap', cardCheckId: started.setupIntentId }, { now: new Date(t0.getTime() + 61 * 60000) }))
      .rejects.toMatchObject({ code: 'card_check_expired' });
  });

  test('a store that doesn’t ask for a card takes orders as before', async () => {
    await mockDb.collection('stickerVenues').doc('v1').set({ ...VENUE, ordering: { enabled: true, leadMinutes: 15 } });
    const order = await orders.place({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap' });
    expect(order.card).toBeNull();
    await expect(orders.startCardCheck({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap' })).rejects.toMatchObject({ code: 'card_not_needed' });
  });

  test('the switch off: a store’s setting is ignored', async () => {
    process.env.ORDER_CARD_CHECK = 'off';
    const order = await orders.place({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap' });
    expect(order.status).toBe('placed');
  });

  test('a bad cart never starts a check', async () => {
    await expect(orders.startCardCheck({ customerId: 'cust', venueId: 'v1', items: [{ itemId: 'nope', qty: 1 }], pickup: 'asap' }))
      .rejects.toMatchObject({ code: 'menu_changed' });
    expect(mockIntents.size).toBe(0);
  });

  test('eight tries a day, then no more checks', async () => {
    for (let i = 0; i < 8; i += 1) await orders.startCardCheck({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap' });
    await expect(orders.startCardCheck({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap' })).rejects.toMatchObject({ code: 'card_check_limit' });
  });
});

describe('web guests', () => {
  beforeEach(async () => {
    await mockDb.collection('stickerVenues').doc('v1').set({ ...VENUE, slug: 'rhino-market' });
    await mockDb.collection('venueSlugs').doc('rhino-market').set({ venueId: 'v1', slug: 'rhino-market' });
  });
  const guest = { name: 'Ana Diaz', phone: '704-555-0123' };

  test('the page says a card is needed, and a guest order needs one', async () => {
    const page = await web.pageFor('rhino-market');
    expect(page.ordering.requireCard).toBe(true);
    await expect(web.placeGuest({ slug: 'rhino-market', guest, items: CART, pickup: 'asap' })).rejects.toMatchObject({ code: 'card_required' });
    const started = await web.startGuestCardCheck({ slug: 'rhino-market', guest, items: CART, pickup: 'asap' });
    passes(started.setupIntentId, { ...VISA, card: { ...VISA.card, wallet: null } });
    const placed = await web.placeGuest({ slug: 'rhino-market', guest, items: CART, pickup: 'asap', cardCheckId: started.setupIntentId });
    expect(placed.order.card.label).toBe('Visa ••4242');
  });

  test('a guest’s check can’t be used under another phone number', async () => {
    const started = await web.startGuestCardCheck({ slug: 'rhino-market', guest, items: CART, pickup: 'asap' });
    passes(started.setupIntentId);
    await expect(web.placeGuest({ slug: 'rhino-market', guest: { name: 'Someone Else', phone: '704-555-9999' }, items: CART, pickup: 'asap', cardCheckId: started.setupIntentId }))
      .rejects.toMatchObject({ code: 'card_check_missing' });
  });

  test('a bot filling the hidden field gets no check', async () => {
    await expect(web.startGuestCardCheck({ slug: 'rhino-market', guest, items: CART, pickup: 'asap', honeypot: 'x' })).rejects.toMatchObject({ code: 'card_check_refused' });
    expect(mockIntents.size).toBe(0);
  });
});

describe('card testers', () => {
  const failed = (si) => ({ type: 'setup_intent.setup_failed', data: { object: { id: si.setupIntentId, metadata: { kind: 'order_card_check' } } } });

  test('three failed tries cancel a check; Fridge Mail’s SetupIntents are left alone', async () => {
    const started = await orders.startCardCheck({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap' });
    await checks.recordFailure(failed(started));
    await checks.recordFailure(failed(started));
    expect(mockIntents.get(started.setupIntentId).status).toBe('requires_payment_method');
    await checks.recordFailure(failed(started));
    expect(mockIntents.get(started.setupIntentId).status).toBe('canceled');
    expect(await checks.recordFailure({ type: 'setup_intent.setup_failed', data: { object: { id: 'seti_fm', metadata: { kind: 'fridgemail_plan' } } } })).toEqual({ ignored: true });
  });

  test('a burst of failures across the site pauses checks and alerts Wes', async () => {
    const now = new Date('2026-12-04T17:10:00Z');
    for (let i = 0; i < rules.LIMITS.failuresPerHour; i += 1) {
      await checks.recordFailure({ type: 'setup_intent.setup_failed', data: { object: { id: `seti_burst${i}`, metadata: { kind: 'order_card_check' } } } }, { now });
    }
    expect(mockAlerts).toHaveLength(1);
    expect(mockAlerts[0].title).toBe('Order card checks paused');
    await expect(orders.startCardCheck({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap' }, { now: new Date(now.getTime() + 60000) }))
      .rejects.toMatchObject({ code: 'card_check_paused' });
  });

  test('checks nobody used are canceled at Stripe after 30 minutes', async () => {
    const t0 = new Date('2026-12-04T12:00:00Z');
    const started = await orders.startCardCheck({ customerId: 'cust', venueId: 'v1', items: CART, pickup: 'asap' }, { now: t0 });
    expect((await checks.sweep({ now: new Date(t0.getTime() + 10 * 60000) })).cardChecksAbandoned).toBe(0);
    expect((await checks.sweep({ now: new Date(t0.getTime() + 31 * 60000) })).cardChecksAbandoned).toBe(1);
    expect(mockIntents.get(started.setupIntentId).status).toBe('canceled');
  });
});
