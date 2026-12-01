// Rider garage + Rider Builds (2026-12-01, KnightATV: "for riders to show off
// their builds… where they have gone riding… some way to shop"). The garage
// is the rider's; the wall shows only what they share, never cost, notes or
// (without opt-in) ride places; the store can hide; report and block work.
process.env.FIREBASE_STORAGE_BUCKET = 'bucket';
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  getFirestore: () => mockDb,
  getStorage: () => ({ bucket: () => ({}) }),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));
jest.mock('../notificationService', () => ({ sendToUser: jest.fn(async () => ({ success: true })) }));
jest.mock('../adminAlerts', () => ({ alertAdmin: jest.fn(async () => {}) }));
jest.mock('../blockService', () => ({ block: jest.fn(async () => ({ alreadyBlocked: false })) }));

const g = require('../riderGarageService');
const sw = require('../storeWidgetService');

const put = (col, id, data) => mockDb.collection(col).doc(id).set(data);
const row = (col, id) => mockDb.rows(col).get(id);
const code = async (promise) => { try { await promise; return null; } catch (e) { return e.code; } };
const PHOTO = 'https://storage.googleapis.com/bucket/garage/a.jpg';
const WIDGET = 'store-knightatv';
const weekAgo = new Date(Date.now() - 30 * 86400000).toISOString();

const member = (uid, extra = {}) => put('storeWidgetMembers', `v1_${uid}`, { venueId: 'v1', userId: uid, widgetId: WIDGET, addedAt: '2026-12-01', removedAt: null, ...extra });

beforeEach(async () => {
  for (const name of ['users', 'stickerVenues', 'storeWidgetMembers', 'riderVehicles', 'riderRides', 'reports']) mockDb.rows(name).clear();
  await put('users', 'owner', { displayName: 'Knight' });
  await put('users', 'rider', { displayName: 'Rider Rob', email: 'rob@example.com', createdAt: weekAgo });
  await put('users', 'other', { displayName: 'Olly', email: 'olly@example.com', createdAt: weekAgo });
  await put('users', 'third', { displayName: 'Tess', email: 'tess@example.com', createdAt: weekAgo });
  await put('stickerVenues', 'v1', { venueName: 'KnightATV', ownerUserId: 'owner', active: true,
    storeWidget: { enabled: true, slug: 'knightatv', sections: { garage: true, builds: true }, createdAt: '2026-11-30' } });
  await member('rider'); await member('other'); await member('third');
});

const raptor = async (uid = 'rider') => (await g.addVehicle(uid, { nickname: 'Raptor', year: 2021, make: 'Yamaha', model: 'Raptor 700R', kind: 'atv', photoUrl: PHOTO })).vehicle;

describe('store sections', () => {
  test('garage and builds are opt-in; an old six-key save keeps them as they were', () => {
    expect(sw.configOf({ storeWidget: { slug: 'abc' } }).sections).toMatchObject({ points: true, garage: false, builds: false });
    const { config, errors } = sw.cleanConfig({ sections: { points: true, specials: true, events: true, shop: true, redeem: true, alerts: false } },
      { slug: 'abc', sections: { garage: true, builds: true } });
    expect(errors).toEqual([]);
    expect(config.sections).toMatchObject({ alerts: false, garage: true, builds: true });
  });

  test('the payload offers the store’s places to ride and says who is on the team', async () => {
    await put('circles', 'c1', { owner: 'owner', name: 'Places We Ride', privacy: 'public' });
    const venue = { venueId: 'v1', ...row('stickerVenues', 'v1') };
    const payload = await sw.payloadFor(venue, 'owner');
    expect(payload.sections.garage).toBe(true);
    expect(payload.me.isTeam).toBe(true);
    expect((await sw.payloadFor(venue, 'rider')).me.isTeam).toBe(false);
  });
});

describe('the rider’s garage', () => {
  test('vehicles, a build log and rides; rides counted onto the vehicle', async () => {
    const v = await raptor();
    await g.saveMod('rider', v.id, null, { title: 'Skid plates', date: '2026-11-02', cost: 189.99, notes: 'Took an hour', boughtAtVenueId: 'v1' });
    await g.saveMod('rider', v.id, null, { title: 'LED light bar', date: '2026-11-20' });
    await g.saveRide('rider', null, { vehicleId: v.id, placeName: 'Uwharrie OHV', date: '2026-11-22', miles: 31 });
    const mine = await g.garage('rider');
    expect(mine.vehicles).toHaveLength(1);
    expect(mine.vehicles[0].mods.map((m) => m.title)).toEqual(['LED light bar', 'Skid plates']); // newest first
    expect(mine.vehicles[0].mods[1].cost).toBe(189.99);
    expect(mine.vehicles[0].rideCount).toBe(1);
    expect(mine.rides[0]).toMatchObject({ placeName: 'Uwharrie OHV', miles: 31 });
  });

  test('bad input is refused; photos must be our uploads', async () => {
    expect(await code(g.addVehicle('rider', {}))).toBe('INVALID_GARAGE');
    expect(await code(g.addVehicle('rider', { nickname: 'X', year: 1800 }))).toBe('INVALID_GARAGE');
    expect(await code(g.addVehicle('rider', { nickname: 'X', photoUrl: 'https://evil.example/x.jpg' }))).toBe('invalid_image');
    const v = await raptor();
    expect(await code(g.saveMod('rider', v.id, null, { title: 'X', date: 'yesterday' }))).toBe('INVALID_GARAGE');
    expect(await code(g.saveRide('rider', null, { placeName: '', date: '2026-11-01' }))).toBe('INVALID_GARAGE');
  });

  test('someone else’s vehicle is not there; deletes are soft', async () => {
    const v = await raptor();
    expect(await code(g.updateVehicle('other', v.id, { nickname: 'Mine now' }))).toBe('NOT_FOUND');
    expect(await code(g.saveRide('other', null, { vehicleId: v.id, placeName: 'Trail', date: '2026-11-01' }))).toBe('NOT_FOUND');
    await g.deleteVehicle('rider', v.id);
    expect(row('riderVehicles', v.id).deletedAt).toBeTruthy();
    expect((await g.garage('rider')).vehicles).toHaveLength(0);
  });

  test('deleting a mod keeps it on the server', async () => {
    const v = await raptor();
    const { vehicle } = await g.saveMod('rider', v.id, null, { title: 'Exhaust', date: '2026-11-01' });
    await g.deleteMod('rider', v.id, vehicle.mods[0].id);
    expect(row('riderVehicles', v.id).mods[0].deletedAt).toBeTruthy();
    expect((await g.garage('rider')).vehicles[0].mods).toHaveLength(0);
  });
});

describe('the Rider Builds wall', () => {
  const sharedRaptor = async () => {
    const v = await raptor();
    await g.saveMod('rider', v.id, null, { title: 'Skid plates', date: '2026-11-02', cost: 189.99, notes: 'secret', boughtAtVenueId: 'v1' });
    await g.saveRide('rider', null, { vehicleId: v.id, placeName: 'Back of my house', date: '2026-11-22' });
    await g.share('rider', v.id, { widgetId: WIDGET, shared: true });
    return v;
  };

  test('nothing shows until shared; then no cost, notes or ride places', async () => {
    const v = await raptor();
    expect((await g.wall('other', WIDGET)).builds).toHaveLength(0);
    await g.saveMod('rider', v.id, null, { title: 'Skid plates', date: '2026-11-02', cost: 189.99, notes: 'secret', boughtAtVenueId: 'v1' });
    await g.saveRide('rider', null, { vehicleId: v.id, placeName: 'Back of my house', date: '2026-11-22' });
    await g.share('rider', v.id, { widgetId: WIDGET, shared: true });
    const [build] = (await g.wall('other', WIDGET)).builds;
    expect(build).toMatchObject({ nickname: 'Raptor', authorName: 'Rider Rob', modCount: 1, boughtHereCount: 1, rideCount: 1, rides: [], isMine: false });
    expect(build.mods[0]).toEqual({ id: expect.any(String), title: 'Skid plates', date: '2026-11-02', photoUrl: null, boughtHere: true });
    expect(JSON.stringify(build)).not.toMatch(/secret|189|Back of my house/);
    // Ride places only when the rider opts in
    await g.share('rider', v.id, { widgetId: WIDGET, shared: true, showRides: true });
    expect((await g.wall('other', WIDGET)).builds[0].rides).toEqual([{ placeName: 'Back of my house', date: '2026-11-22' }]);
  });

  test('sharing counts as having the store’s widget', async () => {
    await member('rider', { removedAt: '2026-11-30' });
    await sharedRaptor();
    expect(row('storeWidgetMembers', 'v1_rider').removedAt).toBeNull();
    expect((await g.wall('other', WIDGET)).builds).toHaveLength(1);
  });

  test('a store without the builds section has no wall and takes no shares', async () => {
    const v = await raptor();
    await mockDb.collection('stickerVenues').doc('v1').update({ storeWidget: { ...row('stickerVenues', 'v1').storeWidget, sections: { garage: true } } });
    expect(await code(g.share('rider', v.id, { widgetId: WIDGET, shared: true }))).toBe('BUILDS_OFF');
    expect((await g.wall('rider', WIDGET)).builds).toEqual([]);
  });

  test('the store hides a build for good; only its team can', async () => {
    const v = await sharedRaptor();
    expect(await code(g.hide({ uid: 'other' }, WIDGET, v.id, { hidden: true }))).toBe('NOT_STORE_TEAM');
    await g.hide({ uid: 'owner' }, WIDGET, v.id, { hidden: true });
    expect((await g.wall('other', WIDGET)).builds).toHaveLength(0);
    await g.share('rider', v.id, { widgetId: WIDGET, shared: false });
    const again = await g.share('rider', v.id, { widgetId: WIDGET, shared: true });
    expect(again.hiddenByStore).toBe(true);
    expect((await g.wall('other', WIDGET)).builds).toHaveLength(0);
    expect(await code(g.build('other', WIDGET, v.id))).toBe('NOT_FOUND');
  });

  test('blocked either way, removed the widget, deleted or banned: off the wall', async () => {
    const v = await sharedRaptor();
    await mockDb.collection('users').doc('other').update({ blockedUsers: ['rider'] });
    expect((await g.wall('other', WIDGET)).builds).toHaveLength(0);
    expect((await g.wall('third', WIDGET)).builds).toHaveLength(1);
    await member('rider', { removedAt: '2026-12-01' });
    expect((await g.wall('third', WIDGET)).builds).toHaveLength(0);
    expect((await g.wall('rider', WIDGET)).builds).toHaveLength(1); // your own, always
    await member('rider');
    await mockDb.collection('users').doc('rider').update({ banned: true });
    expect((await g.wall('third', WIDGET)).builds).toHaveLength(0);
    await mockDb.collection('users').doc('rider').update({ banned: false });
    await g.deleteVehicle('rider', v.id);
    expect((await g.wall('third', WIDGET)).builds).toHaveLength(0);
  });

  test('two trusted reports hide it pending review; the admin can remove it', async () => {
    const v = await sharedRaptor();
    expect(await code(g.report('rider', WIDGET, v.id, { reason: 'spam' }))).toBe('own_build');
    await g.report('other', WIDGET, v.id, { reason: 'spam' });
    expect((await g.wall('third', WIDGET)).builds).toHaveLength(1);
    expect((await g.report('other', WIDGET, v.id, { reason: 'spam' })).alreadyReported).toBe(true);
    await g.report('third', WIDGET, v.id, { reason: 'spam' });
    expect(row('riderVehicles', v.id).moderationStatus).toBe('under_review');
    expect((await g.wall('owner', WIDGET)).builds).toHaveLength(0);
    expect(require('../moderationService').contentRef('rider_build', v.id)).not.toBeNull();
  });

  test('block goes through the one block service', async () => {
    await g.blockRider('other', 'rider');
    expect(require('../blockService').block).toHaveBeenCalledWith('other', 'rider');
  });
});
