// FavCircles Business paid by card on the web (Wes, 2026-12-16), next to the
// App Store subscription: one account, one subscription, one source.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));
jest.mock('../../middleware/firebaseAuth', () => ({ invalidateUserCache: () => {} }));
const mockMails = [];
jest.mock('../emailService', () => ({ sendEmail: async (m) => { mockMails.push(m); return {}; } }));
const mockAlerts = [];
jest.mock('../adminAlerts', () => ({ alertAdmin: async (a) => { mockAlerts.push(a); return true; } }));
process.env.BUSINESS_CARD_BILLING = '1';
process.env.ONLINE_STORES = '1';

const rules = require('../businessBillingRules');
const billing = require('../businessBilling');
const { storeState } = require('../onlineStore/storeState');

const now = new Date('2026-12-16T12:00:00Z');
const secs = (iso) => Math.floor(new Date(iso).getTime() / 1000);
const END = '2027-01-16T12:00:00.000Z';
const sub = (over = {}) => ({ id: 'sub_1', object: 'subscription', status: 'active', current_period_end: secs(END), cancel_at_period_end: false,
  metadata: { kind: 'business', userId: 'maya', venueId: 'v1' }, ...over });
const user = async () => (await mockDb.collection('users').doc('maya').get()).data();
const stripe = (over = {}) => ({
  priceByLookupKey: async () => ({ id: 'price_1', unit_amount: 4999 }),
  ensureCustomer: async () => ({ id: 'cus_1' }),
  createSubscriptionCheckout: async (args) => { stripe.last = args; return { url: 'https://checkout.stripe.com/c/pay/cs_1' }; },
  getCheckoutSession: async () => ({ id: 'cs_1', mode: 'subscription', status: 'complete', payment_status: 'paid', amount_total: 4999, metadata: { kind: 'business', userId: 'maya', venueId: 'v1' }, subscription: sub() }),
  getSubscription: async () => sub(),
  cancelSubscriptionAtPeriodEnd: async () => sub({ cancel_at_period_end: true }),
  resumeSubscription: async () => sub(),
  ...over
});

beforeEach(async () => {
  for (const c of ['users', 'stickerVenues']) mockDb.rows(c).clear();
  mockMails.length = 0; mockAlerts.length = 0;
  await mockDb.collection('users').doc('maya').set({ displayName: 'Maya Lin', email: 'maya@example.com' });
  await mockDb.collection('stickerVenues').doc('v1').set({ venueName: 'Maya’s Candles', ownerUserId: 'maya', isVirtual: true, onlineStore: { status: 'approved' } });
});

describe('rules', () => {
  test('a Stripe subscription as the account’s fields', () => {
    expect(rules.fieldsFrom(sub(), { now })).toEqual({ ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: END, ownerSubscriptionSource: 'stripe',
      ownerSubscriptionProductId: 'favcircles_business_monthly', ownerStripeSubscriptionId: 'sub_1', ownerSubscriptionCancelAtPeriodEnd: false });
    expect(rules.fieldsFrom(sub({ status: 'trialing' }), { now }).ownerSubscriptionStatus).toBe('trial');
    expect(rules.fieldsFrom(sub({ status: 'canceled' }), { now }).ownerSubscriptionStatus).toBe('expired');
    expect(rules.fieldsFrom(sub({ status: 'unpaid' }), { now }).ownerSubscriptionStatus).toBe('expired');
  });
  test('a failed renewal keeps the store on for a week, then it ends', () => {
    const ended = secs('2026-12-14T12:00:00Z');
    const f = rules.fieldsFrom(sub({ status: 'past_due', current_period_end: ended }), { now });
    expect(f).toMatchObject({ ownerSubscriptionStatus: 'grace_period', ownerSubscriptionExpiryDate: '2026-12-21T12:00:00.000Z' });
    expect(rules.fieldsFrom(sub({ status: 'past_due', current_period_end: secs('2026-12-01T12:00:00Z') }), { now }).ownerSubscriptionStatus).toBe('expired');
  });
  test('newer Stripe shapes: the period end on the item, the subscription under the invoice’s parent', () => {
    const s = sub({ current_period_end: undefined, items: { data: [{ current_period_end: secs(END), quantity: 1 }] } });
    expect(rules.fieldsFrom(s, { now }).ownerSubscriptionExpiryDate).toBe(END);
    expect(rules.invoiceSubscriptionId({ subscription: 'sub_1' })).toBe('sub_1');
    expect(rules.invoiceSubscriptionId({ parent: { subscription_details: { subscription: 'sub_2' } } })).toBe('sub_2');
    expect(rules.invoiceKind({ parent: { subscription_details: { metadata: { kind: 'business' } } } })).toBe('business');
    expect(rules.invoiceKind({ subscription_details: { metadata: { kind: 'fridgemail' } } })).toBe('fridgemail');
    expect(rules.invoiceKind({})).toBeNull();
  });
  test('one source at a time: the other side never overwrites a running subscription', () => {
    const apple = { ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: END };
    const card = { ...apple, ownerSubscriptionSource: 'stripe' };
    expect(rules.mayWrite(apple, 'stripe', { now })).toBe(false);
    expect(rules.mayWrite(card, 'apple', { now })).toBe(false);
    expect(rules.mayWrite(card, 'stripe', { now })).toBe(true);
    expect(rules.mayWrite(apple, 'apple', { now })).toBe(true);
    expect(rules.mayWrite({}, 'stripe', { now })).toBe(true);
    expect(rules.mayWrite({ ownerSubscriptionStatus: 'expired', ownerSubscriptionSource: 'stripe' }, 'apple', { now })).toBe(true);
    expect(rules.mayWrite({ ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: '2026-12-01T00:00:00Z' }, 'stripe', { now })).toBe(true);
  });
  test('who may start paying by card', () => {
    expect(rules.canStartCard({}, { now })).toEqual({ ok: true });
    expect(rules.canStartCard({ ownerSubscriptionStatus: 'trial', ownerSubscriptionExpiryDate: END }, { now })).toMatchObject({ ok: false, code: 'subscribed_in_app' });
    expect(rules.canStartCard({ ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: END, ownerSubscriptionSource: 'stripe' }, { now })).toMatchObject({ ok: false, code: 'already_subscribed' });
  });
});

describe('the checkout link', () => {
  const venue = { venueId: 'v1', venueName: 'Maya’s Candles', ownerUserId: 'maya', isVirtual: true, onlineStore: { status: 'approved' } };
  test('for the owner of an approved store: Stripe’s page, the metadata on the session and the subscription', async () => {
    const s = stripe();
    const out = await billing.checkoutLink({ uid: 'maya', email: 'maya@example.com' }, venue, { stripe: s });
    expect(out.url).toContain('checkout.stripe.com');
    expect(stripe.last).toMatchObject({ customerId: 'cus_1', priceId: 'price_1', metadata: { kind: 'business', userId: 'maya', venueId: 'v1' } });
    expect(stripe.last.successUrl).toContain('/api/billing/business/done?session_id={CHECKOUT_SESSION_ID}');
    expect((await user()).stripeBusinessCustomerId).toBe('cus_1');
  });
  test('refused: not the owner, not approved yet, already subscribed, no price, switched off', async () => {
    const s = stripe();
    await expect(billing.checkoutLink({ uid: 'maya' }, { ...venue, ownerUserId: 'someone' }, { stripe: s })).rejects.toMatchObject({ code: 'not_owner' });
    await expect(billing.checkoutLink({ uid: 'maya' }, { ...venue, onlineStore: { status: 'pending' } }, { stripe: s })).rejects.toMatchObject({ code: 'not_approved' });
    await expect(billing.checkoutLink({ uid: 'maya' }, venue, { stripe: stripe({ priceByLookupKey: async () => null }) })).rejects.toMatchObject({ code: 'no_price' });
    await mockDb.collection('users').doc('maya').update({ ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: '2999-01-01T00:00:00Z' });
    await expect(billing.checkoutLink({ uid: 'maya' }, venue, { stripe: s })).rejects.toMatchObject({ code: 'subscribed_in_app' });
    process.env.BUSINESS_CARD_BILLING = '0';
    await expect(billing.checkoutLink({ uid: 'maya' }, venue, { stripe: s })).rejects.toMatchObject({ status: 503 });
    process.env.BUSINESS_CARD_BILLING = '1';
  });
});

describe('Stripe’s events', () => {
  test('coming back from checkout switches Business on, records the payment, and tells FavCircles once', async () => {
    const out = await billing.finishCheckout('cs_1', { stripe: stripe(), now });
    expect(out).toEqual({ complete: true, applied: true, reason: null });
    const u = await user();
    expect(u).toMatchObject({ ownerSubscriptionStatus: 'active', ownerSubscriptionSource: 'stripe', ownerStripeSubscriptionId: 'sub_1', ownerSubscriptionExpiryDate: END });
    expect(u.ownerFirstPaidAt).toBeTruthy();
    expect(u.ownerSubscriptionVenueId).toBeUndefined(); // an online store rides the account
    expect(storeState({ onlineStore: { status: 'approved' } }, u, { now })).toMatchObject({ paid: true, canSell: true, canRequestDomain: true });
    expect(mockAlerts).toHaveLength(1);
    await billing.finishCheckout('cs_1', { stripe: stripe(), now }); // the webhook repeating it
    expect(mockAlerts).toHaveLength(1);
  });
  test('a physical store is bound to the subscription', async () => {
    await mockDb.collection('stickerVenues').doc('v1').set({ venueName: 'Sal’s', ownerUserId: 'maya' });
    await billing.mirror(sub(), { now });
    expect((await user()).ownerSubscriptionVenueId).toBe('v1');
  });
  test('a paid invoice marks the account paid; an unpaid checkout or a $0 invoice does not', async () => {
    await billing.mirror(sub(), { now });
    expect((await user()).ownerFirstPaidAt).toBeUndefined();
    expect(storeState({ onlineStore: { status: 'approved' } }, await user(), { now }).paid).toBe(false);
    await billing.handleStripeEvent({ type: 'invoice.paid', data: { object: { object: 'invoice', customer: 'cus_1', subscription: 'sub_1', amount_paid: 0 } } }, { stripe: stripe(), now });
    expect((await user()).ownerFirstPaidAt).toBeUndefined();
    await billing.handleStripeEvent({ type: 'invoice.paid', data: { object: { object: 'invoice', customer: 'cus_1', subscription: 'sub_1', amount_paid: 4999 } } }, { stripe: stripe(), now });
    expect((await user()).ownerFirstPaidAt).toBeTruthy();
  });
  test('a failed payment: a week of grace and an email; cancelling ends it at the period end', async () => {
    await billing.mirror(sub(), { now });
    const pastDue = stripe({ getSubscription: async () => sub({ status: 'past_due' }) });
    await billing.handleStripeEvent({ type: 'invoice.payment_failed', data: { object: { object: 'invoice', customer: 'cus_1', subscription: 'sub_1' } } }, { stripe: pastDue, now });
    expect((await user()).ownerSubscriptionStatus).toBe('grace_period');
    expect(mockMails[0].subject).toContain('didn’t go through');
    await billing.handleStripeEvent({ type: 'customer.subscription.deleted', data: { object: sub({ status: 'canceled' }) } }, { stripe: stripe(), now });
    expect((await user()).ownerSubscriptionStatus).toBe('expired');
  });
  test('a first payment that never went through changes nothing: the store is still “never started”, not lapsed', async () => {
    for (const status of ['incomplete', 'incomplete_expired']) {
      expect(await billing.mirror(sub({ status }), { now })).toMatchObject({ ignored: true, reason: 'never_started' });
    }
    expect((await user()).ownerSubscriptionStatus).toBeUndefined();
  });
  test('an App Store subscription that is running is left alone', async () => {
    await mockDb.collection('users').doc('maya').update({ ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: END });
    const out = await billing.mirror(sub(), { now });
    expect(out).toMatchObject({ ignored: true, reason: 'apple_running' });
    expect((await user()).ownerSubscriptionSource).toBeUndefined();
  });
  test('whose event it is: ours by metadata or by our customer, never Fridge Mail’s', async () => {
    expect(await billing.owns(sub())).toBe(true);
    expect(await billing.owns({ object: 'subscription', metadata: { kind: 'fridgemail' } })).toBe(false);
    expect(await billing.owns({ object: 'checkout.session', metadata: { kind: 'business' } })).toBe(true);
    expect(await billing.owns({ object: 'invoice', customer: 'cus_unknown' })).toBe(false);
    await mockDb.collection('users').doc('maya').update({ stripeBusinessCustomerId: 'cus_1' });
    expect(await billing.owns({ object: 'invoice', customer: 'cus_1' })).toBe(true);
    expect(await billing.owns({ object: 'invoice', customer: 'cus_1', subscription_details: { metadata: { kind: 'fridgemail' } } })).toBe(false);
  });
  test('cancel and resume are for card subscriptions', async () => {
    await expect(billing.cancel({ uid: 'maya' }, { stripe: stripe(), now })).rejects.toMatchObject({ code: 'not_card_subscription' });
    await billing.mirror(sub(), { now });
    const out = await billing.cancel({ uid: 'maya' }, { stripe: stripe(), now });
    expect(out).toMatchObject({ subscribed: true, source: 'stripe', endsAtPeriodEnd: true });
    expect((await billing.resume({ uid: 'maya' }, { stripe: stripe(), now })).endsAtPeriodEnd).toBe(false);
  });
});
