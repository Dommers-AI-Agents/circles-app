// The store widget endpoints over HTTP: customer routes under /api/widgets
// (static /stores/mine before /stores/:widgetId; refusals as
// { success:false, code, message }) and the owner's under /api/rewards.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  getFirestore: () => mockDb,
  getStorage: () => ({ bucket: () => ({}) }),
  getAuth: () => ({}),
  getMessaging: () => ({}),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue,
  admin: { firestore: { FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue } }
}));
let mockUser = { uid: 'cust' };
jest.mock('../../middleware/firebaseAuth', () => ({
  protect: (req, res, next) => { req.user = { ...mockUser }; next(); },
  optionalAuth: (req, res, next) => next()
}));
jest.mock('../../middleware/appAttestMonitor', () => (req, res, next) => next());
jest.mock('../../services/notificationService', () => ({ sendToUser: jest.fn(async () => ({ success: true })) }));
jest.mock('../../services/piggyBankService', () => ({ credit: jest.fn(async () => {}) }));
const express = require('express');

let server;
let base;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/widgets', require('../widgetRoutes'));
  app.use('/api/rewards', require('../rewardRoutes'));
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

const call = async (method, path, body) => {
  const res = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};
const put = (col, id, data) => mockDb.collection(col).doc(id).set(data);

beforeEach(async () => {
  for (const name of ['stickerVenues', 'users', 'storeWidgetMembers', 'redemptionCodes', 'globalPlaces', 'circles', 'rateLimits']) mockDb.rows(name).clear();
  mockUser = { uid: 'cust' };
  await put('users', 'owner', { ownerManuallyVerified: true });
  await put('users', 'cust', {});
  await put('stickerVenues', 'v1', { venueName: 'KnightATV', ownerUserId: 'owner', active: true });
});

test('owner sets it up; a customer adds, reads, lists and removes it', async () => {
  mockUser = { uid: 'owner' };
  let res = await call('GET', '/api/rewards/venues/v1/store-widget');
  expect(res.status).toBe(200);
  expect(res.body.data).toMatchObject({ config: null, suggestedSlug: 'knightatv', members: 0, installUrl: null, access: { allowed: true } });
  res = await call('PUT', '/api/rewards/venues/v1/store-widget', { tagline: 'Ride more' });
  expect(res.status).toBe(200);
  expect(res.body.data).toMatchObject({ config: { slug: 'knightatv', tagline: 'Ride more', enabled: true }, installUrl: 'https://api.favcircles.com/app/widget/store-knightatv' });

  mockUser = { uid: 'cust' };
  expect((await call('PUT', '/api/rewards/venues/v1/store-widget', { tagline: 'x' })).status).toBe(403); // not the team

  res = await call('POST', '/api/widgets/stores/store-knightatv/add');
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ success: true, store: { widgetId: 'store-knightatv', title: 'KnightATV', subtitle: 'Ride more' } });
  res = await call('GET', '/api/widgets/stores/mine');
  expect(res.body).toMatchObject({ success: true, stores: [{ widgetId: 'store-knightatv' }] });
  res = await call('GET', '/api/widgets/stores/store-knightatv');
  expect(res.body).toMatchObject({ success: true, store: { widgetId: 'store-knightatv' }, me: { added: true }, installUrl: 'https://api.favcircles.com/app/widget/store-knightatv' });
  expect((await call('DELETE', '/api/widgets/stores/store-knightatv')).body).toEqual({ success: true, ok: true });
  expect((await call('GET', '/api/widgets/stores/mine')).body.stores).toEqual([]);
});

test('refusals carry their codes', async () => {
  let res = await call('GET', '/api/widgets/stores/store-nobody');
  expect(res.status).toBe(404);
  expect(res.body).toMatchObject({ success: false, code: 'STORE_WIDGET_NOT_FOUND' });

  await put('stickerVenues', 'v1', { venueName: 'KnightATV', ownerUserId: 'owner', active: true, isVirtual: true, storeWidget: { enabled: true, slug: 'knightatv' } });
  await put('stickerVenues', 'v2', { venueName: 'Elsewhere', ownerUserId: 'owner', active: true });
  await put('redemptionCodes', 'ELSE2345', { venueId: 'v2', points: 10, active: true });
  res = await call('POST', '/api/widgets/stores/store-knightatv/redeem', { code: 'ELSE2345' });
  expect(res.status).toBe(400);
  expect(res.body).toMatchObject({ success: false, code: 'CODE_OTHER_STORE' });
  res = await call('POST', '/api/widgets/stores/store-knightatv/follow', { follow: true, alerts: true });
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('NO_PLACE');
});

test('after the free 90 days a non-Business owner is told to upgrade', async () => {
  await put('users', 'owner', {});
  await put('stickerVenues', 'v1', { venueName: 'KnightATV', ownerUserId: 'owner', active: true, storeWidget: { enabled: true, slug: 'knightatv', createdAt: '2025-01-01T00:00:00Z' } });
  mockUser = { uid: 'owner' };
  const res = await call('PUT', '/api/rewards/venues/v1/store-widget', { tagline: 'x' });
  expect(res.status).toBe(403);
  expect(res.body).toMatchObject({ success: false, code: 'UPGRADE_REQUIRED', upgradeRequired: true, freeUntil: '2025-04-01T00:00:00.000Z' });
  // Customers still see it
  mockUser = { uid: 'cust' };
  expect((await call('GET', '/api/widgets/stores/store-knightatv')).status).toBe(200);
});
