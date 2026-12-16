// Online stores made through an AI assistant (Wes, 2026-12-16): create →
// a person approves → preview → paid Business → live; shipped orders;
// domain requests; "can't do that yet" requests.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb, FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue }));
const mockPushes = [];
jest.mock('../notifyQuiet', () => ({ sendInBackground: (uid, n) => mockPushes.push({ uid, ...n }) }));
const mockMails = [];
jest.mock('../emailService', () => ({ sendEmail: async (m) => { mockMails.push(m); return {}; } }));
const mockAlerts = [];
jest.mock('../adminAlerts', () => ({ alertAdmin: async (a) => { mockAlerts.push(a); return true; } }));
// The card is held on the store's own Stripe: stand in for that account
jest.mock('../payments/orderPayments', () => ({
  holdForOrder: async ({ lines, payment, tip }) => ({
    payment: { provider: 'stripe', paymentId: 'pi_1', status: 'held', captureOn: payment.captureOn,
      amount: require('../payments/paymentRules').totals(lines, { taxRateBps: payment.taxRateBps, tip: payment.tips ? tip : null, shippingCents: payment.shippingCents || 0 }) },
    card: { brand: 'visa', last4: '4242' }
  }),
  // Like the real one, the outcome is written back onto the order
  settle: async (id, o, action) => {
    const out = { ...o.payment, status: action === 'accept' ? 'charged' : action === 'expire' || action === 'decline' ? 'released' : 'charged' };
    await mockDb.collection('orders').doc(id).update({ payment: out });
    return out;
  },
  paymentView: (p) => p || null,
  releaseQuietly: async () => {}, reconcileStuck: async () => ({}), sweepIntents: async () => ({}),
  prepareIntent: async () => ({ paymentIntentId: 'pi_1' })
}));
jest.mock('../notificationService', () => ({}));
process.env.JWT_SECRET = 'test-secret';
process.env.ONLINE_STORES = '1';
process.env.STORE_SITE_HOSTS = '1';
process.env.STORE_SITE_DESIGN = '1';
process.env.POS_PAYMENTS = 'on';

const stores = require('../onlineStore/onlineStoreService');
const domains = require('../onlineStore/domainRequests');
const features = require('../featureRequests');
const fulfilment = require('../orders/fulfilmentRules');
const rules = require('../orders/orderRules');
const paymentRules = require('../payments/paymentRules');
const web = require('../orders/webOrderService');
const orders = require('../orders/orderService');
const pages = require('../../views/orderPage');
const { normalizeMenu } = require('../venueStorefront');

const OWNER = { uid: 'maya', email: 'maya@example.com', displayName: 'Maya Lin' };
const later = new Date(Date.now() + 20 * 24 * 3600 * 1000).toISOString();
const PAID = { ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: later };
const MENU = { sections: [{ id: 's1', name: 'Candles', items: [{ id: 'c1', name: 'Cedar candle', price: '24', description: '8 oz' }, { id: 'c2', name: 'Custom scent', price: 'ask' }] }] };
const SHIP_TO = { name: 'Ana Ruiz', line1: '12 Oak Ave', city: 'Charlotte', state: 'nc', zip: '28202' };
const GUEST = { name: 'Ana Ruiz', phone: '(704) 555-0100', email: 'ana@example.com' };
let n = 0;
const createVenue = async (data) => {
  n += 1;
  const venueId = `os${n}`;
  await mockDb.collection('stickerVenues').doc(venueId).set({ ...data, placeName: data.venueName, windowCode: `WIN${n}`, registerCode: `REG${n}`, active: true, managerUserIds: [] });
  return { venueId, ...data, placeName: data.venueName, windowCode: `WIN${n}` };
};
const venueDoc = async (id) => ({ venueId: id, ...(await mockDb.collection('stickerVenues').doc(id).get()).data() });
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  for (const c of ['orders', 'stickerVenues', 'venueSlugs', 'globalPlaces', 'users', 'dailyBudgets', 'storeDomainRequests', 'featureRequests']) mockDb.rows(c).clear();
  mockPushes.length = 0; mockMails.length = 0; mockAlerts.length = 0;
  await mockDb.collection('users').doc('maya').set({ displayName: 'Maya Lin', email: 'maya@example.com' });
});

/** A store created, approved, with a catalog, shipping and its own Stripe: ready to sell once paid. */
async function readyStore({ paid = true } = {}) {
  const made = await stores.create(OWNER, { name: 'Maya’s Candles', category: 'retail', about: 'Hand-poured in Charlotte.' }, { createVenue });
  await stores.decide(made.venueId, 'approve', { adminUid: 'wes' });
  await mockDb.collection('stickerVenues').doc(made.venueId).update({
    'storefront.menu': MENU,
    ordering: { enabled: true, leadMinutes: 15, fulfilment: { mode: 'ship', shippingCents: 650, note: 'Ships in 3 to 5 days' },
      payment: { mode: 'pos', provider: 'stripe', client: { provider: 'stripe', publishableKey: 'pk_test', stripeAccount: 'acct_1' }, taxRateBps: 725 } }
  });
  if (paid) await mockDb.collection('users').doc('maya').update(PAID);
  return made.venueId;
}

describe('creating an online store', () => {
  test('free to create: waits for approval, gets an address, FavCircles is told', async () => {
    const view = await stores.create(OWNER, { name: 'Maya’s Candles', category: 'retail', about: 'Hand-poured in Charlotte.', website: 'mayascandles.example' }, { createVenue });
    expect(view).toMatchObject({ name: 'Maya’s Candles', status: 'pending', paid: false, live: false, canSell: false, nextStep: 'waiting_for_approval', contactEmail: 'maya@example.com', website: 'https://mayascandles.example' });
    expect(view.siteUrl).toBe('https://mayas-candles.favcircles.com');
    expect(view.previewUrl).toContain('https://mayas-candles.favcircles.com?preview=');
    const v = await venueDoc(view.venueId);
    expect(v).toMatchObject({ isVirtual: true, slug: 'mayas-candles', description: 'Hand-poured in Charlotte.' });
    expect(v.onlineStore.status).toBe('pending');
    expect(mockAlerts).toHaveLength(1);
    expect(mockAlerts[0].title).toContain('Maya’s Candles');
    expect(mockAlerts[0].minIntervalMs).toBe(0);
  });
  test('one per account; a bad name, kind, website or email is refused', async () => {
    await stores.create(OWNER, { name: 'Maya’s Candles' }, { createVenue });
    await expect(stores.create(OWNER, { name: 'Second store' }, { createVenue })).rejects.toMatchObject({ status: 409, code: 'already_have_store' });
    const other = { uid: 'bo', email: 'bo@example.com' };
    await expect(stores.create(other, { name: 'X' }, { createVenue })).rejects.toMatchObject({ code: 'bad_store' });
    await expect(stores.create(other, { name: 'Bo Fix', category: 'casino' }, { createVenue })).rejects.toMatchObject({ code: 'bad_store' });
    await expect(stores.create(other, { name: 'Bo Fix', website: 'not a site' }, { createVenue })).rejects.toMatchObject({ code: 'bad_store' });
    await expect(stores.create({ uid: 'noemail' }, { name: 'Bo Fix' }, { createVenue })).rejects.toMatchObject({ code: 'bad_store' });
  });
  test('a store made in the app before this is sent for approval, not duplicated', async () => {
    await mockDb.collection('stickerVenues').doc('old').set({ venueName: 'Old Brand', placeName: 'Old Brand', isVirtual: true, ownerUserId: 'maya', active: true });
    const view = await stores.create(OWNER, { name: 'Ignored new name' }, { createVenue });
    expect(view).toMatchObject({ venueId: 'old', name: 'Old Brand', status: 'pending' });
    expect(mockDb.rows('stickerVenues').size).toBe(1);
  });
  test('off without the switch', async () => {
    process.env.ONLINE_STORES = '0';
    await expect(stores.create(OWNER, { name: 'Maya’s Candles' }, { createVenue })).rejects.toMatchObject({ status: 503 });
    process.env.ONLINE_STORES = '1';
  });
  test('the owner edits the profile; a cover photo must be one stored with us', async () => {
    const made = await stores.create(OWNER, { name: 'Maya’s Candles' }, { createVenue });
    const v = await venueDoc(made.venueId);
    const out = await stores.updateProfile(v, { about: 'Soy candles.', phone: '704-555-0101' });
    expect(out).toMatchObject({ about: 'Soy candles.', phone: '704-555-0101', name: 'Maya’s Candles' });
    await expect(stores.updateProfile(v, { coverPhotoUrl: 'https://evil.example/x.jpg' })).rejects.toMatchObject({ code: 'bad_image' });
    mockAlerts.length = 0;
    expect((await stores.updateProfile(v, { name: 'Maya Candle Co' })).name).toBe('Maya Candle Co');
    expect(mockAlerts[0].title).toBe('Online store renamed: Maya’s Candles → Maya Candle Co');
    await expect(stores.updateProfile(v, {})).rejects.toMatchObject({ code: 'bad_store' });
  });
});

describe('approval, preview and going live', () => {
  test('waiting: the page exists but only the preview link opens it; approved: open, marked preview; paid: live', async () => {
    const made = await stores.create(OWNER, { name: 'Maya’s Candles', about: 'Hand-poured.' }, { createVenue });
    let page = await web.pageFor('mayas-candles');
    expect(page.store).toMatchObject({ online: true, reachable: false, preview: true, indexable: false, canSell: false });
    expect(await stores.listForReview()).toHaveLength(1);

    const approved = await stores.decide(made.venueId, 'approve', { adminUid: 'wes' });
    expect(approved).toMatchObject({ status: 'approved', nextStep: 'subscribe' });
    expect(mockMails[0]).toMatchObject({ to: 'maya@example.com' });
    expect(mockMails[0].subject).toContain('approved');
    page = await web.pageFor('mayas-candles');
    expect(page.store).toMatchObject({ reachable: true, preview: true, indexable: false, canSell: false });
    expect(page.paused).toBe(false);
    expect(await web.sitemapSlugs()).toEqual([]);

    await mockDb.collection('users').doc('maya').update(PAID);
    page = await web.pageFor('mayas-candles');
    expect(page.store).toMatchObject({ reachable: true, preview: false, indexable: true, canSell: true });
    expect((await web.sitemapSlugs()).map((s) => s.slug)).toEqual(['mayas-candles']);
  });
  test('a free period is not paid: still a preview, nothing sold', async () => {
    const id = await readyStore({ paid: false });
    await mockDb.collection('users').doc('maya').update({ ownerSubscriptionStatus: 'trial', ownerSubscriptionExpiryDate: later });
    const page = await web.pageFor('mayas-candles');
    expect(page.store).toMatchObject({ preview: true, canSell: false });
    expect(page.ordering).toBeNull();
    expect((await stores.ownerView(await venueDoc(id))).nextStep).toBe('subscribe');
  });
  test('declined: closed, the owner is told why', async () => {
    const made = await stores.create(OWNER, { name: 'Nike Official' }, { createVenue });
    const out = await stores.decide(made.venueId, 'decline', { adminUid: 'wes', reason: 'We couldn’t confirm this is your brand.' });
    expect(out).toMatchObject({ status: 'declined', declineReason: 'We couldn’t confirm this is your brand.' });
    expect(mockMails[0].text).toContain('couldn’t confirm');
    expect((await web.pageFor('nike-official')).store.reachable).toBe(false);
    await expect(stores.decide(made.venueId, 'maybe')).rejects.toMatchObject({ code: 'bad_decision' });
  });
  test('the page is filled from the store’s own profile, and reads as an online store', async () => {
    await readyStore();
    const page = await web.pageFor('mayas-candles');
    const p = { ...web.projection(page.venue, page.place, { live: page.live, ordering: page.ordering }), ...(await web.siteProjection(page.venue, page.place, { live: page.live })) };
    expect(p).toMatchObject({ name: 'Maya’s Candles', address: null, email: 'maya@example.com', onlineOnly: true, description: 'Hand-poured in Charlotte.', offeringsLabel: 'Products' });
    const html = pages.renderOrderPage(p, { canonicalUrl: 'https://mayas-candles.favcircles.com', payment: page.ordering.payment });
    expect(html).toContain('"@type":"OnlineStore"');
    expect(html).toContain('mailto:maya@example.com');
    expect(html).toContain('$6.50 shipping');
    expect(html).toContain('name="shipLine1"');
    expect(html).not.toContain('name="pickup"');
    expect(html).not.toContain('Tip the staff');
    expect(html).not.toContain('Directions');
    const preview = pages.renderOrderPage({ ...p, ordering: null }, { canonicalUrl: 'https://mayas-candles.favcircles.com', noindex: true, storePreview: 'unpaid' });
    expect(preview).toContain('Preview: this store isn’t open yet.');
    expect(preview).toContain('<meta name="robots" content="noindex">');
  });
});

describe('nothing public shows a store nobody approved', () => {
  test('its codes and its widget page stay closed until approval; a declined store can’t be designed', async () => {
    const { hiddenFromPublic } = require('../onlineStore/storeState');
    const made = await stores.create(OWNER, { name: 'Maya’s Candles' }, { createVenue });
    const v = await venueDoc(made.venueId);
    expect(hiddenFromPublic(v)).toBe(true);
    expect(hiddenFromPublic({ venueName: 'A bakery with an address' })).toBe(false);
    const rewards = require('../rewardService');
    rewards.db = mockDb;
    expect(await rewards.findVenueByCode(v.windowCode)).toBeNull();
    expect(require('../storeWidgetService').isLive({ ...v, storeWidget: { enabled: true, slug: 'mayas' } })).toBe(false);
    await stores.decide(made.venueId, 'approve', { adminUid: 'wes' });
    expect((await rewards.findVenueByCode(v.windowCode)).venueId).toBe(made.venueId);
    await stores.decide(made.venueId, 'decline', { adminUid: 'wes', reason: 'Taken down.' });
    expect(await rewards.findVenueByCode(v.windowCode)).toBeNull();
    await expect(require('../storeSiteDesignService').assertOpen(await venueDoc(made.venueId))).rejects.toMatchObject({ code: 'store_declined' });
  });
  test('a store that existed before keeps its own About when none is sent', async () => {
    await mockDb.collection('stickerVenues').doc('old').set({ venueName: 'Old Brand', placeName: 'Old Brand', isVirtual: true, ownerUserId: 'maya', active: true, description: 'Parts since 1999.' });
    const view = await stores.create(OWNER, { name: 'Old Brand' }, { createVenue });
    expect(view.about).toBe('Parts since 1999.');
    expect((await venueDoc('old')).description).toBe('Parts since 1999.');
  });
});

describe('the catalog', () => {
  test('pictures survive a save from a client that doesn’t send them; null removes one', () => {
    const { keepItemPhotos } = require('../venueStorefront');
    const saved = { sections: [{ id: 's1', items: [{ id: 'a', name: 'Cedar', photoUrl: 'https://x.favcircles.com/a.jpg' }, { id: 'b', name: 'Fig', photoUrl: 'https://x.favcircles.com/b.jpg' }] }] };
    const out = keepItemPhotos({ sections: [{ id: 's1', name: 'Candles', items: [{ id: 'a', name: 'Cedar', price: '25' }, { id: 'b', name: 'Fig', photoUrl: null }, { name: 'New' }] }] }, saved);
    expect(out.sections[0].items.map((i) => i.photoUrl)).toEqual(['https://x.favcircles.com/a.jpg', null, undefined]);
    expect(keepItemPhotos({ sections: [] }, null)).toEqual({ sections: [] });
  });
  test('a product’s picture must be stored with us', () => {
    const bad = normalizeMenu({ sections: [{ name: 'Candles', items: [{ name: 'Cedar', price: '24', photoUrl: 'https://evil.example/c.jpg' }] }] });
    expect(bad.errors[0]).toContain('Cedar');
    const ok = normalizeMenu({ sections: [{ name: 'Candles', items: [{ name: 'Cedar', price: '24', photoUrl: 'https://cedar.favcircles.com/c.jpg' }, { name: 'Pine', price: '20' }] }] });
    expect(ok.errors).toEqual([]);
    expect(ok.value.sections[0].items[0].photoUrl).toBe('https://cedar.favcircles.com/c.jpg');
    expect(ok.value.sections[0].items[1]).not.toHaveProperty('photoUrl');
  });
});

describe('how orders reach customers', () => {
  test('a store with no address ships (never pickup); the owner’s setting is checked', () => {
    expect(fulfilment.fulfilmentFor({ isVirtual: true })).toEqual({ mode: 'ship', shippingCents: 0, note: null });
    expect(fulfilment.fulfilmentFor({})).toEqual({ mode: 'pickup', shippingCents: 0, note: null });
    expect(fulfilment.fulfilmentFor({ isVirtual: true, ordering: { fulfilment: { mode: 'pickup' } } }).mode).toBe('ship');
    expect(fulfilment.normalizeFulfilment({ mode: 'ship', shipping: '6.5', note: ' Ships Mondays ' }, { isVirtual: true })).toEqual({ mode: 'ship', shippingCents: 650, note: 'Ships Mondays' });
    expect(fulfilment.normalizeFulfilment({ mode: 'service', shipping: 9 }, { isVirtual: true }).shippingCents).toBe(0);
    expect(() => fulfilment.normalizeFulfilment({ mode: 'pickup' }, { isVirtual: true })).toThrow(expect.objectContaining({ code: 'no_counter' }));
    expect(() => fulfilment.normalizeFulfilment({ mode: 'ship', shipping: -1 }, {})).toThrow(expect.objectContaining({ code: 'bad_shipping' }));
    expect(() => fulfilment.normalizeFulfilment({ mode: 'drone' }, {})).toThrow(expect.objectContaining({ code: 'bad_fulfilment' }));
  });
  test('addresses: US, complete', () => {
    expect(fulfilment.shipToFor(SHIP_TO)).toEqual({ name: 'Ana Ruiz', line1: '12 Oak Ave', line2: null, city: 'Charlotte', state: 'NC', zip: '28202', country: 'US' });
    for (const broken of [{ ...SHIP_TO, zip: '282' }, { ...SHIP_TO, state: 'ZZ' }, { ...SHIP_TO, line1: '' }, null]) {
      expect(() => fulfilment.shipToFor(broken)).toThrow(expect.objectContaining({ code: 'bad_address' }));
    }
  });
  test('shipped and service orders need the store’s own Stripe; they carry shipping, no tip, charged on accept', () => {
    const base = { isVirtual: true, storefront: { menu: MENU }, ordering: { enabled: true, fulfilment: { mode: 'ship', shippingCents: 650 } } };
    expect(rules.orderingFor(base, { live: true })).toBeNull();
    const square = { ...base, ordering: { ...base.ordering, payment: { mode: 'pos', provider: 'square', client: {} } } };
    expect(rules.orderingFor(square, { live: true, posMode: 'on' })).toBeNull();
    const stripe = { ...base, ordering: { ...base.ordering, payment: { mode: 'pos', provider: 'stripe', client: {}, captureOn: 'pickup' } } };
    const o = rules.orderingFor(stripe, { live: true, posMode: 'on' });
    expect(o.fulfilment.mode).toBe('ship');
    expect(o.payment).toMatchObject({ provider: 'stripe', tips: false, captureOn: 'accept', shippingCents: 650, fulfilment: 'ship' });
  });
  test('the total adds shipping, untaxed', () => {
    const lines = [{ name: 'Cedar candle', price: '24', qty: 2 }];
    expect(paymentRules.totals(lines, { taxRateBps: 725, shippingCents: 650 })).toEqual({ subtotal: 4800, tax: 348, tip: 0, shipping: 650, total: 5798, currency: 'usd' });
    expect(paymentRules.totals(lines, { taxRateBps: 725 })).toEqual({ subtotal: 4800, tax: 348, tip: 0, total: 5148, currency: 'usd' });
  });
});

describe('a shipped order', () => {
  test('placed with an address → the store hears where it goes → accepted and charged → shipped with tracking', async () => {
    const id = await readyStore();
    await expect(web.placeGuest({ slug: 'mayas-candles', guest: GUEST, items: [{ itemId: 'c1', qty: 2 }], pay: { client: { paymentIntentId: 'pi_1' } } }))
      .rejects.toMatchObject({ code: 'bad_address' });
    const placed = await web.placeGuest({ slug: 'mayas-candles', guest: GUEST, items: [{ itemId: 'c1', qty: 2 }], shipTo: SHIP_TO, pay: { client: { paymentIntentId: 'pi_1' }, tip: { percent: 20 } } });
    await flush();
    expect(placed.order).toMatchObject({ status: 'placed', statusLabel: 'Waiting for the store' });
    expect(placed.order.fulfilment).toEqual({ mode: 'ship', shippingCents: 650, shipToSummary: 'Charlotte, NC' });
    expect(placed.order.payment.amount).toEqual({ subtotal: 4800, tax: 348, tip: 0, shipping: 650, total: 5798, currency: 'usd' });
    expect(mockPushes.find((p) => p.type === 'order_new').body).toContain('Ship to Ana Ruiz, 12 Oak Ave, Charlotte, NC 28202');
    expect(mockMails.find((m) => m.to === 'ana@example.com').text).toContain('It ships to Ana Ruiz');

    const orderId = placed.order.orderId;
    await expect(orders.storeAction(id, orderId, 'ready', { actorId: 'maya' })).rejects.toMatchObject({ code: 'bad_action' });
    const accepted = await orders.storeAction(id, orderId, 'accept', { actorId: 'maya' });
    expect(accepted).toMatchObject({ status: 'accepted', statusLabel: 'Being packed', readyAt: null });
    expect(accepted.fulfilment.shipTo).toMatchObject({ line1: '12 Oak Ave' });
    expect(accepted.payment.status).toBe('charged');
    const shipped = await orders.storeAction(id, orderId, 'picked_up', { actorId: 'maya', tracking: 'USPS 9400 1000 0000 0000' });
    await flush();
    expect(shipped).toMatchObject({ status: 'picked_up', statusLabel: 'Shipped', tracking: 'USPS 9400 1000 0000 0000' });
    expect(mockMails.some((m) => m.to === 'ana@example.com' && /has shipped/.test(m.subject + m.text))).toBe(true);
  });
  test('the store has three days to answer, not thirty minutes', async () => {
    await readyStore();
    const placed = await web.placeGuest({ slug: 'mayas-candles', guest: GUEST, items: [{ itemId: 'c1', qty: 1 }], shipTo: SHIP_TO, pay: { client: { paymentIntentId: 'pi_1' } } });
    const at = (hours) => new Date(Date.now() + hours * 3600 * 1000);
    expect((await orders.sweep({ now: at(2) })).expired).toBe(0);
    expect((await mockDb.collection('orders').doc(placed.order.orderId).get()).data().status).toBe('placed');
    expect((await orders.sweep({ now: at(73) })).expired).toBe(1);
    expect((await mockDb.collection('orders').doc(placed.order.orderId).get()).data().status).toBe('expired');
  });
  test('not from the app (it has no address form), and an item with no set price can’t be paid for', async () => {
    const id = await readyStore();
    await mockDb.collection('users').doc('cust').set({ displayName: 'Cy' });
    await expect(orders.place({ customerId: 'cust', venueId: id, items: [{ itemId: 'c1', qty: 1 }], pickup: 'asap' })).rejects.toMatchObject({ code: 'web_only' });
    await expect(web.placeGuest({ slug: 'mayas-candles', guest: GUEST, items: [{ itemId: 'c2', qty: 1 }], shipTo: SHIP_TO, pay: { client: { paymentIntentId: 'pi_1' } } }))
      .rejects.toMatchObject({ code: 'price_at_counter' });
  });
  test('a shipped order needs the customer’s email: that’s where tracking goes', async () => {
    await readyStore();
    await expect(web.placeGuest({ slug: 'mayas-candles', guest: { name: 'Ana Ruiz', phone: '(704) 555-0100' }, items: [{ itemId: 'c1', qty: 1 }], shipTo: SHIP_TO, pay: { client: { paymentIntentId: 'pi_1' } } }))
      .rejects.toMatchObject({ code: 'bad_email' });
  });
  test('an unpaid store takes no orders', async () => {
    await readyStore({ paid: false });
    await expect(web.placeGuest({ slug: 'mayas-candles', guest: GUEST, items: [{ itemId: 'c1', qty: 1 }], shipTo: SHIP_TO, pay: { client: { paymentIntentId: 'pi_1' } } }))
      .rejects.toMatchObject({ code: 'ordering_off' });
  });
});

describe('asking for a domain', () => {
  const free = { looksAvailable: async () => true };
  test('names: one we register, without www', () => {
    expect(domains.normalizeRequested('https://WWW.MayasCandles.com/')).toEqual({ domain: 'mayascandles.com', tld: 'com' });
    expect(() => domains.normalizeRequested('shop.mayascandles.com')).toThrow(expect.objectContaining({ code: 'bad_domain' }));
    expect(() => domains.normalizeRequested('mayascandles.io')).toThrow(expect.objectContaining({ code: 'tld_not_offered' }));
    expect(() => domains.normalizeRequested('x.favcircles.com')).toThrow(expect.objectContaining({ code: 'bad_domain' }));
  });
  test('only once the store has really paid; FavCircles is told what to do', async () => {
    const id = await readyStore({ paid: false });
    await expect(domains.request(await venueDoc(id), OWNER, { domain: 'mayascandles.com' }, free)).rejects.toMatchObject({ status: 403, code: 'business_required' });
    await mockDb.collection('users').doc('maya').update(PAID);
    const out = await domains.request(await venueDoc(id), OWNER, { domain: 'www.mayascandles.com' }, free);
    expect(out).toMatchObject({ domain: 'mayascandles.com', status: 'requested', available: true });
    expect(out.message).toContain('isn’t reserved until then');
    const alert = mockAlerts[mockAlerts.length - 1];
    expect(alert.title).toContain('mayascandles.com');
    expect(alert.body).toContain('store-domain.js add mayas-candles www.mayascandles.com');
    await expect(domains.request(await venueDoc(id), OWNER, { domain: 'othername.com' }, free)).rejects.toMatchObject({ code: 'request_open' });
  });
  test('a taken name is refused with what to do if it’s theirs; a store waiting for approval can’t ask', async () => {
    const id = await readyStore();
    await expect(domains.request(await venueDoc(id), OWNER, { domain: 'candles.com' }, { looksAvailable: async () => false }))
      .rejects.toMatchObject({ code: 'domain_taken', message: expect.stringContaining('email wesley@favcircles.com') });
    const pending = await stores.create({ uid: 'bo', email: 'bo@example.com' }, { name: 'Bo Fix' }, { createVenue });
    await expect(domains.request(await venueDoc(pending.venueId), { uid: 'bo' }, { domain: 'bofix.com' }, free)).rejects.toMatchObject({ code: 'not_approved' });
  });
  test('when it’s live the owner is emailed', async () => {
    const id = await readyStore();
    const out = await domains.request(await venueDoc(id), OWNER, { domain: 'mayascandles.com' }, free);
    mockMails.length = 0;
    expect((await domains.setStatus(out.id, { status: 'registered', adminUid: 'wes' })).status).toBe('registered');
    expect(mockMails).toHaveLength(0);
    await domains.setStatus(out.id, { status: 'live', adminUid: 'wes' });
    expect(mockMails[0]).toMatchObject({ to: 'maya@example.com', subject: 'mayascandles.com is live' });
    await expect(domains.setStatus(out.id, { status: 'done' })).rejects.toMatchObject({ code: 'bad_status' });
  });
  test('the look before asking is a hint', async () => {
    expect(await domains.check('mayascandles.com', free)).toMatchObject({ domain: 'mayascandles.com', available: true });
    expect((await domains.check('mayascandles.com', { looksAvailable: async () => null })).message).toContain('couldn’t check');
    expect(await domains.looksAvailable('x.com', { fetchImpl: async () => ({ status: 404 }) })).toBe(true);
    expect(await domains.looksAvailable('x.com', { fetchImpl: async () => ({ status: 200 }) })).toBe(false);
    expect(await domains.looksAvailable('x.com', { fetchImpl: async () => { throw new Error('down'); } })).toBeNull();
    // An ending whose directory we haven't checked is never called available
    expect(await domains.looksAvailable('x.co', { fetchImpl: async () => ({ status: 404 }) })).toBeNull();
    expect(await domains.looksAvailable('x.org', { fetchImpl: async (u) => ({ status: u.includes('publicinterestregistry') ? 404 : 500 }) })).toBe(true);
  });
});

describe('“FavCircles can’t do that yet”', () => {
  test('stored, FavCircles is told every time, and the follow-up reaches the person', async () => {
    const made = await features.submit(OWNER, { text: 'Let customers book a time slot for a fitting.', goal: 'Setting up my tailoring store', assistant: 'Claude' });
    expect(mockAlerts[0]).toMatchObject({ minIntervalMs: 0 });
    expect(mockAlerts[0].body).toContain('book a time slot');
    expect(mockAlerts[0].body).toContain('Asked through: Claude');
    expect(await features.list()).toHaveLength(1);
    await expect(features.setStatus(made.id, { status: 'built', tellThem: true })).rejects.toMatchObject({ code: 'no_note' });
    const out = await features.setStatus(made.id, { status: 'built', note: 'You can now ask your assistant to add booking times.', tellThem: true, adminUid: 'wes' });
    expect(out).toMatchObject({ status: 'built' });
    expect(out.followedUpAt).toBeTruthy();
    expect(mockMails[0]).toMatchObject({ to: 'maya@example.com' });
    expect(mockMails[0].text).toContain('book a time slot');
    expect((await features.list({ status: 'new' }))).toHaveLength(0);
  });
  test('too short, too long or empty is refused', () => {
    expect(() => features.parseRequest({ text: '' })).toThrow(expect.objectContaining({ code: 'empty' }));
    expect(() => features.parseRequest({ text: 'short' })).toThrow(expect.objectContaining({ code: 'too_short' }));
    expect(() => features.parseRequest({ text: 'x'.repeat(1001) })).toThrow(expect.objectContaining({ code: 'too_long' }));
  });
});
