// Store widgets (2026-11-30): a store's own widget in FavCircles. Slugs,
// the 90-day free window, what the payload shows, and the widget's Redeem
// refusing another store's code before it is burned.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  getFirestore: () => mockDb,
  getStorage: () => ({ bucket: () => ({}) }),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));
jest.mock('../notificationService', () => ({ sendToUser: jest.fn(async () => ({ success: true })) }));
jest.mock('../piggyBankService', () => ({ credit: jest.fn(async () => {}) }));

const sw = require('../storeWidgetService');

const DAY = 86400000;
const put = (col, id, data) => mockDb.collection(col).doc(id).set(data);
const row = (col, id) => mockDb.rows(col).get(id);
const code = async (promise) => { try { await promise; return null; } catch (e) { return e.code; } };
const owner = { uid: 'owner' };

beforeEach(async () => {
  for (const name of ['globalPlaces', 'places', 'circles', 'stickerVenues', 'users', 'storeWidgetMembers', 'redemptionCodes', 'rewardEvents']) mockDb.rows(name).clear();
  await put('users', 'owner', { displayName: 'Knight' });
  await put('users', 'cust', { rewardPointsByVenue: { v1: { points: 40, venueName: 'KnightATV' } } });
  await put('globalPlaces', 'g1', { name: 'KnightATV', address: '1 Main St', followers: [], location: { type: 'Point', coordinates: [-80.8, 35.2] }, googleData: { phone: '704-555-0100', website: 'https://knightatv.com' } });
  await put('stickerVenues', 'v1', { venueName: 'KnightATV', ownerUserId: 'owner', globalPlaceId: 'g1', active: true, location: { lat: 35.2, lng: -80.8 }, placeAddress: '1 Main St',
    offers: [{ offerId: 'o1', title: 'Free sticker', pointsCost: 100, active: true }],
    announcements: [{ announcementId: 'a1', title: 'Ride day', message: 'Saturday 9am', createdAt: '2026-11-01', expiresAt: null }] });
});

describe('slugs', () => {
  test('the shape, and widget ids', () => {
    expect(sw.isValidSlug('knightatv')).toBe(true);
    expect(sw.isValidSlug('k')).toBe(false); // 2 at least
    expect(sw.isValidSlug('-abc')).toBe(false);
    expect(sw.isValidSlug('Abc')).toBe(false);
    expect(sw.isValidSlug('a'.repeat(30))).toBe(true);
    expect(sw.isValidSlug('a'.repeat(31))).toBe(false);
    expect(sw.widgetIdFor('knightatv')).toBe('store-knightatv');
    expect(sw.widgetIdFor('a'.repeat(30))).toMatch(/^[a-z][a-z0-9_-]{1,47}$/);
    expect(sw.slugFromWidgetId('store-knightatv')).toBe('knightatv');
    expect(sw.slugFromWidgetId('water')).toBeNull();
    expect(sw.slugFromWidgetId('store-BAD!')).toBeNull();
  });

  test('suggested from the store name, made unique', async () => {
    expect(sw.slugify('Knight ATV')).toBe('knight-atv');
    expect(sw.slugify('Sal’s Café & Bar')).toBe('sals-cafe-and-bar');
    expect(sw.slugify('!!!')).toBe('store');
    expect(sw.slugify('x'.repeat(50))).toHaveLength(30);
    expect(await sw.suggestSlug({ venueId: 'v9', venueName: 'KnightATV' })).toBe('knightatv');
    await put('stickerVenues', 'v2', { venueName: 'Other', storeWidget: { slug: 'knightatv' } });
    expect(await sw.suggestSlug({ venueId: 'v9', venueName: 'KnightATV' })).toBe('knightatv-2');
    // A store's own slug is free for it
    expect(await sw.suggestSlug({ venueId: 'v2', venueName: 'KnightATV' })).toBe('knightatv');
  });
});

describe('access: free 90 days, then Business to edit', () => {
  const now = Date.parse('2026-12-01T00:00:00Z');
  const venueAt = (createdAt) => ({ venueId: 'v1', storeWidget: { slug: 'knightatv', createdAt } });
  test('window', () => {
    expect(sw.accessFor({ venueId: 'v1' }, {}, { now })).toEqual({ allowed: true, freeUntil: null, reason: 'not_started' });
    const fresh = sw.accessFor(venueAt(new Date(now - 89 * DAY).toISOString()), {}, { now });
    expect(fresh).toMatchObject({ allowed: true, reason: 'free_window' });
    expect(fresh.freeUntil).toBe(new Date(now + DAY).toISOString());
    expect(sw.accessFor(venueAt(new Date(now - 91 * DAY).toISOString()), {}, { now })).toMatchObject({ allowed: false, reason: 'upgrade_required' });
  });
  test('Business, a comp or a super-user caller keeps it open', () => {
    const old = venueAt(new Date(now - 400 * DAY).toISOString());
    const future = new Date(Date.now() + 30 * DAY).toISOString();
    expect(sw.accessFor(old, { ownerManuallyVerified: true }, { now }).reason).toBe('business');
    const paid = { ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: future, ownerSubscriptionVenueId: 'v1' };
    expect(sw.accessFor(old, paid, { now }).reason).toBe('business');
    // Business bought for another store doesn't cover this one
    expect(sw.accessFor(old, { ...paid, ownerSubscriptionVenueId: 'v9' }, { now }).allowed).toBe(false);
    expect(sw.accessFor({ ...old, loyaltyComped: true }, {}, { now }).reason).toBe('business');
    expect(sw.accessFor(old, {}, { now, callerIsSuperUser: true }).reason).toBe('super_user');
  });
});

describe('owner saves', () => {
  const venue = async () => ({ venueId: 'v1', ...row('stickerVenues', 'v1') });

  test('creating starts the 90 days once; createdAt never comes from the body', async () => {
    const out = await sw.saveConfig(await venue(), owner, { tagline: 'Ride more', createdAt: '2020-01-01T00:00:00Z' }, { now: Date.parse('2026-11-30T00:00:00Z') });
    expect(out.installUrl).toBe('https://api.favcircles.com/app/widget/store-knightatv');
    expect(out.config).toMatchObject({ enabled: true, slug: 'knightatv', tagline: 'Ride more', accentHex: '#1F6FEB', symbolName: 'storefront.fill', createdAt: '2026-11-30T00:00:00.000Z' });
    expect(out.config.sections).toEqual({ points: true, specials: true, events: true, shop: true, redeem: true, alerts: true, garage: false, builds: false });
    await sw.saveConfig(await venue(), owner, { accentHex: '#ff0000' }, { now: Date.parse('2026-12-05T00:00:00Z') });
    expect(row('stickerVenues', 'v1').storeWidget).toMatchObject({ createdAt: '2026-11-30T00:00:00.000Z', accentHex: '#FF0000', tagline: 'Ride more' });
  });

  test('after the window: 403 upgradeRequired, nothing changes', async () => {
    await sw.saveConfig(await venue(), owner, {}, { now: Date.parse('2026-01-01T00:00:00Z') });
    let caught;
    try { await sw.saveConfig(await venue(), owner, { tagline: 'Late' }, { now: Date.parse('2026-06-01T00:00:00Z') }); } catch (e) { caught = e; }
    expect(caught).toMatchObject({ status: 403, code: 'UPGRADE_REQUIRED', details: { upgradeRequired: true, freeUntil: '2026-04-01T00:00:00.000Z' } });
    expect(row('stickerVenues', 'v1').storeWidget.tagline).toBeNull();
  });

  test('bad input, taken slugs, circles that aren’t yours', async () => {
    expect(await code(sw.saveConfig(await venue(), owner, { slug: 'No Spaces', tagline: 'x'.repeat(81) }))).toBe('INVALID_STORE_WIDGET');
    expect(await code(sw.saveConfig(await venue(), owner, { shopLinks: [{ title: 'Shop', url: 'http://insecure.com' }] }))).toBe('INVALID_STORE_WIDGET');
    expect(await code(sw.saveConfig(await venue(), owner, { sections: { points: 'yes' } }))).toBe('INVALID_STORE_WIDGET');
    await put('stickerVenues', 'v2', { venueName: 'Other', storeWidget: { slug: 'taken', previousSlugs: ['oldtaken'] } });
    expect(await code(sw.saveConfig(await venue(), owner, { slug: 'taken' }))).toBe('SLUG_TAKEN');
    expect(await code(sw.saveConfig(await venue(), owner, { slug: 'oldtaken' }))).toBe('SLUG_TAKEN');
    await put('circles', 'c-other', { owner: 'someone', name: 'Theirs' });
    expect(await code(sw.saveConfig(await venue(), owner, { eventsCircleId: 'c-other' }))).toBe('CIRCLE_NOT_YOURS');
    // A manager can't pick (or see) the owner's personal circles; a super-user can
    await put('circles', 'c-owner', { owner: 'owner', name: 'Owner private' });
    expect(await code(sw.saveConfig(await venue(), { uid: 'manager' }, { eventsCircleId: 'c-owner' }))).toBe('CIRCLE_NOT_YOURS');
    expect((await sw.ownerView(await venue(), { uid: 'manager' })).circles).toEqual([]);
    expect((await sw.ownerView(await venue(), { uid: 'admin', isSuperUser: true })).circles.map((c) => c.id)).toEqual(['c-owner']);
    expect(row('stickerVenues', 'v1').storeWidget).toBeUndefined();
  });

  test('a circle picked from another account still shows in the editor, and survives other saves', async () => {
    // KnightATV: an admin picked the brand account's circle; the owner and managers don't own it
    await put('circles', 'c-brand', { owner: 'brand', name: 'ConferencesAttending' });
    await sw.saveConfig(await venue(), owner, { slug: 'knightatv' });
    mockDb.rows('stickerVenues').get('v1').storeWidget.eventsCircleId = 'c-brand';
    expect((await sw.ownerView(await venue(), owner)).circles).toEqual([{ id: 'c-brand', name: 'ConferencesAttending' }]);
    expect((await sw.ownerView(await venue(), { uid: 'manager' })).circles.map((c) => c.id)).toEqual(['c-brand']);
    await sw.saveConfig(await venue(), owner, { tagline: 'Ride on', eventsCircleId: 'c-brand' });
    expect(row('stickerVenues', 'v1').storeWidget).toMatchObject({ tagline: 'Ride on', eventsCircleId: 'c-brand' });
  });

  test('a renamed slug still finds the store (installed widgets, printed links)', async () => {
    await sw.saveConfig(await venue(), owner, { slug: 'knightatv' });
    await sw.saveConfig(await venue(), owner, { slug: 'knight-atv' });
    expect(row('stickerVenues', 'v1').storeWidget.previousSlugs).toEqual(['knightatv']);
    expect((await sw.findVenueBySlug('knightatv')).venueId).toBe('v1');
    expect((await sw.resolveLive('store-knightatv')).venueId).toBe('v1');
    await sw.saveConfig(await venue(), owner, { slug: 'knightatv' }); // back again
    expect(row('stickerVenues', 'v1').storeWidget.previousSlugs).toEqual(['knight-atv']);
  });

  test('owner view: config, members, circles, access', async () => {
    await put('circles', 'c1', { owner: 'owner', name: 'Find us at' });
    await put('circles', 'c2', { owner: 'owner', name: 'Old', deletedAt: '2026-01-01' });
    const before = await sw.ownerView(await venue(), owner);
    expect(before).toMatchObject({ config: null, suggestedSlug: 'knightatv', members: 0, installUrl: null, access: { allowed: true, reason: 'not_started' } });
    expect(before.circles).toEqual([{ id: 'c1', name: 'Find us at' }]);
    await sw.saveConfig(await venue(), owner, { eventsCircleId: 'c1' });
    await sw.addMember('cust', 'store-knightatv');
    await sw.addMember('cust2', 'store-knightatv');
    await sw.removeMember('cust2', 'store-knightatv');
    const after = await sw.ownerView(await venue(), owner);
    expect(after).toMatchObject({ members: 1, installUrl: 'https://api.favcircles.com/app/widget/store-knightatv', config: { eventsCircleId: 'c1' } });
  });
});

describe('customer payload', () => {
  const setup = async (storeWidget = {}, ownerExtra = {}) => {
    await put('users', 'owner', { displayName: 'Knight', ...ownerExtra });
    await put('circles', 'c1', { owner: 'owner', name: 'Find us at', privacy: 'public' });
    await put('places', 'p1', { circleId: 'c1', addedBy: 'owner', name: 'Spring Rally', address: 'Speedway', globalPlaceId: 'gp1', privateNotes: 'secret', createdAt: '2026-11-01' });
    await put('places', 'p2', { circleId: 'c1', addedBy: 'owner', name: 'Private stop', privacy: 'private', createdAt: '2026-11-02' });
    await put('places', 'p3', { circleId: 'c1', addedBy: 'owner', name: 'Gone', deletedAt: '2026-11-03', createdAt: '2026-11-03' });
    await put('places', 'p4', { circleId: 'c1', addedBy: 'owner', name: 'Expo', publicNotes: 'Booth 12', privacy: 'public', createdAt: '2026-11-04' });
    await put('stickerVenues', 'v1', { ...row('stickerVenues', 'v1'),
      storeWidget: { enabled: true, slug: 'knightatv', eventsCircleId: 'c1', shopLinks: [{ title: 'Parts', url: 'https://knightatv.com/parts' }], createdAt: '2026-11-30T00:00:00Z', ...storeWidget } });
    return sw.resolveLive('store-knightatv');
  };

  test('everything on, loyalty live', async () => {
    const venue = await setup({}, { ownerManuallyVerified: true, storefront: { enabled: true, website: 'https://knightatv.com', catalogUrl: 'https://shop.knightatv.com', about: 'ATVs and more', contactEmail: 'hi@knightatv.com' } });
    const p = await sw.payloadFor(venue, 'cust');
    expect(p.store).toMatchObject({ widgetId: 'store-knightatv', venueId: 'v1', title: 'KnightATV', subtitle: 'Points, specials and more', about: 'ATVs and more', website: 'https://knightatv.com', phone: '704-555-0100', email: 'hi@knightatv.com', address: '1 Main St', isVirtual: false, globalPlaceId: 'g1', lat: 35.2, lng: -80.8 });
    expect(p.me).toEqual({ added: false, points: 40, nextReward: { title: 'Free sticker', points: 100 }, following: false, alerts: false, isTeam: false });
    expect(p.specials.map((s) => [s.kind, s.id])).toEqual([['offer', 'o1'], ['announcement', 'a1']]);
    // Only what a stranger could see; never private notes
    expect(p.events).toEqual([
      { id: 'gp1', title: 'Spring Rally', subtitle: 'Speedway', date: null, globalPlaceId: 'gp1' },
      { id: 'p4', title: 'Expo', subtitle: 'Booth 12', date: null, globalPlaceId: null }
    ]);
    expect(JSON.stringify(p)).not.toContain('secret');
    expect(p.shop).toEqual([
      { title: 'Parts', url: 'https://knightatv.com/parts' },
      { title: 'Shop', url: 'https://shop.knightatv.com' },
      { title: 'Website', url: 'https://knightatv.com' }
    ]);
    expect(p.installUrl).toBe('https://api.favcircles.com/app/widget/store-knightatv');
  });

  test('sections off come back empty; specials and next reward need live loyalty', async () => {
    // Loyalty comes with the widget for its first 90 days (Wes, 2026-11-30):
    // a brand-new widget on a free plan shows its specials
    const fresh = await setup({ createdAt: new Date(Date.now() - 86400000).toISOString() }, {});
    expect((await sw.payloadFor(fresh, 'cust')).specials.length).toBeGreaterThan(0);

    const venue = await setup({ sections: { specials: false, events: false, shop: false } }, { ownerManuallyVerified: true });
    const p = await sw.payloadFor(venue, 'cust');
    expect(p.sections).toMatchObject({ specials: false, events: false, shop: false, points: true });
    expect([p.specials, p.events, p.shop]).toEqual([[], [], []]);

    // No Business, no comp, and the widget's 90 days are over
    const lapsed = await setup({ createdAt: '2026-01-01T00:00:00Z' }, {});
    const q = await sw.payloadFor(lapsed, 'cust');
    expect(q.specials).toEqual([]);
    expect(q.me).toMatchObject({ points: 40, nextReward: null });
    expect(q.events).toHaveLength(2); // the widget itself stays up for customers
  });

  test('a private circle shows no events; a virtual store has no address', async () => {
    const venue = await setup();
    await put('circles', 'c1', { owner: 'owner', name: 'Find us at', privacy: 'private' });
    expect((await sw.payloadFor(venue, 'cust')).events.map((e) => e.title)).toEqual(['Expo']); // its own tier wins
    await put('stickerVenues', 'v1', { ...row('stickerVenues', 'v1'), isVirtual: true });
    const p = await sw.payloadFor(await sw.resolveLive('store-knightatv'), 'cust');
    expect(p.store).toMatchObject({ isVirtual: true, address: null, lat: null, lng: null });
  });

  test('unknown or switched off: 404 STORE_WIDGET_NOT_FOUND', async () => {
    expect(await code(setup({ enabled: false }))).toBe('STORE_WIDGET_NOT_FOUND');
    expect(await code(sw.resolveLive('store-knightatv'))).toBe('STORE_WIDGET_NOT_FOUND');
    expect(await code(sw.resolveLive('store-nobody'))).toBe('STORE_WIDGET_NOT_FOUND');
    expect(await code(sw.addMember('cust', 'store-knightatv'))).toBe('STORE_WIDGET_NOT_FOUND');
  });
});

describe('membership', () => {
  beforeEach(async () => {
    await put('stickerVenues', 'v1', { ...row('stickerVenues', 'v1'), storeWidget: { enabled: true, slug: 'knightatv', tagline: 'Ride more', createdAt: '2026-11-30T00:00:00Z' } });
    await put('stickerVenues', 'v2', { venueName: 'Off', active: true, storeWidget: { enabled: true, slug: 'offstore' } });
  });

  test('add is idempotent, remove keeps the row, mine lists live stores only', async () => {
    const added = await sw.addMember('cust', 'store-knightatv');
    expect(added.store).toEqual({ widgetId: 'store-knightatv', venueId: 'v1', title: 'KnightATV', subtitle: 'Ride more', symbolName: 'storefront.fill', accentHex: '#1F6FEB', coverUrl: null });
    const first = row('storeWidgetMembers', 'v1_cust');
    await sw.addMember('cust', 'store-knightatv');
    expect(row('storeWidgetMembers', 'v1_cust').addedAt).toBe(first.addedAt);
    await sw.addMember('cust', 'store-offstore');
    expect((await sw.listMine('cust')).stores.map((s) => s.widgetId)).toEqual(['store-knightatv', 'store-offstore']);

    await put('stickerVenues', 'v2', { ...row('stickerVenues', 'v2'), storeWidget: { enabled: false, slug: 'offstore' } });
    expect((await sw.listMine('cust')).stores.map((s) => s.widgetId)).toEqual(['store-knightatv']);

    expect(await sw.removeMember('cust', 'store-knightatv')).toEqual({ ok: true });
    expect(row('storeWidgetMembers', 'v1_cust').removedAt).toEqual(expect.any(String));
    expect((await sw.listMine('cust')).stores).toEqual([]);
    expect((await sw.payloadFor(await sw.resolveLive('store-knightatv'), 'cust')).me.added).toBe(false);
    await sw.addMember('cust', 'store-knightatv');
    expect(row('storeWidgetMembers', 'v1_cust').removedAt).toBeNull();
    expect(await sw.removeMember('cust', 'store-nobody')).toEqual({ ok: true });
  });
});

describe('redeem and follow from the widget', () => {
  beforeEach(async () => {
    await put('users', 'owner', { ownerManuallyVerified: true });
    await put('stickerVenues', 'v1', { ...row('stickerVenues', 'v1'), storeWidget: { enabled: true, slug: 'knightatv', createdAt: '2026-11-30T00:00:00Z' } });
    await put('stickerVenues', 'v2', { venueName: 'Elsewhere', ownerUserId: 'owner', active: true });
    await put('redemptionCodes', 'HERE2345', { venueId: 'v1', points: 25, active: true });
    await put('redemptionCodes', 'ELSE2345', { venueId: 'v2', points: 25, active: true });
  });

  test('another store’s code: 400 CODE_OTHER_STORE and the code is not burned', async () => {
    let caught;
    try { await sw.redeemAtStore('cust', 'store-knightatv', 'else2345'); } catch (e) { caught = e; }
    expect(caught).toMatchObject({ status: 400, code: 'CODE_OTHER_STORE' });
    expect(row('redemptionCodes', 'ELSE2345').active).toBe(true);
  });

  test('this store’s code: points, the store balance, a message', async () => {
    const out = await sw.redeemAtStore('cust', 'store-knightatv', ' here2345 ');
    // The balance is the store's, read back after the award (the fake store
    // keeps a dotted update key literally, so it reads the pre-award 40 here)
    const stored = require('../rewardService').venuePointsFrom(row('users', 'cust'), 'v1');
    expect(out).toEqual({ points: 25, balance: stored, message: '+25 points at KnightATV' });
    expect(row('users', 'cust').rewardPoints).toBe(25);
    expect(row('redemptionCodes', 'HERE2345')).toMatchObject({ active: false, redeemedBy: 'cust' });
    expect(await code(sw.redeemAtStore('cust', 'store-knightatv', 'HERE2345'))).toBe('CODE_USED');
  });

  test('redeem switched off', async () => {
    await put('stickerVenues', 'v1', { ...row('stickerVenues', 'v1'), storeWidget: { enabled: true, slug: 'knightatv', sections: { redeem: false } } });
    expect(await code(sw.redeemAtStore('cust', 'store-knightatv', 'HERE2345'))).toBe('REDEEM_OFF');
  });

  test('follow with alerts, then unfollow (alerts go too); no place → NO_PLACE', async () => {
    expect(await sw.setFollow('cust', 'store-knightatv', { follow: true, alerts: true })).toEqual({ following: true, alerts: true });
    expect(row('globalPlaces', 'g1').followers).toEqual(['cust']);
    expect(await sw.setFollow('cust', 'store-knightatv', { follow: true, alerts: false })).toEqual({ following: true, alerts: false });
    expect(await sw.setFollow('cust', 'store-knightatv', { follow: false })).toEqual({ following: false, alerts: false });
    await put('stickerVenues', 'v3', { venueName: 'Online', isVirtual: true, active: true, storeWidget: { enabled: true, slug: 'online' } });
    expect(await code(sw.setFollow('cust', 'store-online', { follow: true }))).toBe('NO_PLACE');
    await put('stickerVenues', 'v4', { venueName: 'Stale', active: true, globalPlaceId: 'gGone', storeWidget: { enabled: true, slug: 'stale' } });
    expect(await code(sw.setFollow('cust', 'store-stale', { follow: true }))).toBe('NO_PLACE');
  });
});

describe('place page menu', () => {
  test('offers the widget while it is live, and knows whether you added it', async () => {
    await put('stickerVenues', 'v1', { ...row('stickerVenues', 'v1'), storeWidget: { enabled: true, slug: 'knightatv', createdAt: '2026-11-30' } });
    const venue = { venueId: 'v1', ...row('stickerVenues', 'v1') };
    expect(await sw.placePageWidget(venue, 'cust')).toEqual({ widgetId: 'store-knightatv', title: 'KnightATV', added: false });
    await sw.addMember('cust', 'store-knightatv');
    expect((await sw.placePageWidget(venue, 'cust')).added).toBe(true);
    expect(await sw.placePageWidget({ ...venue, storeWidget: { ...venue.storeWidget, enabled: false } }, 'cust')).toBeNull();
    expect(await sw.placePageWidget({ venueId: 'v9', venueName: 'No widget' }, 'cust')).toBeNull();
  });
});
