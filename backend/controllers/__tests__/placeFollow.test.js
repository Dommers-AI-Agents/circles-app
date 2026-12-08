// POST/DELETE /api/places/:id/follow and the bell, pinned after the follow
// rules moved to services/placeFollowService (shared with store widgets).
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  getFirestore: () => mockDb,
  getStorage: () => ({ bucket: () => ({}) }),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));
jest.mock('../../services/notificationService', () => ({ sendToUser: jest.fn(async () => ({ success: true })) }));

const ctl = require('../placeFollowController');

const put = (col, id, data) => mockDb.collection(col).doc(id).set(data);
const call = async (handler, id, uid = 'cust') => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  const next = jest.fn();
  await handler({ params: { id }, user: { uid } }, res, next);
  return { ...res, next };
};

beforeEach(async () => {
  for (const name of ['globalPlaces', 'places', 'circles', 'users']) mockDb.rows(name).clear();
  await put('users', 'cust', {});
  await put('globalPlaces', 'g1', { name: 'KnightATV', address: '1 Main St', category: 'store', followers: ['other'], photos: [] });
});

test('follow: the body, followers[], followedPlaces and the "Places I Follow" copy', async () => {
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const res = await call(ctl.followPlace, 'g1');
  log.mockRestore();
  expect(res.statusCode).toBe(200);
  expect(res.body).toEqual({ success: true, following: true, followersCount: 2, globalPlaceId: 'g1', circleId: expect.any(String) });
  expect(mockDb.rows('globalPlaces').get('g1')).toMatchObject({ followers: ['other', 'cust'], followersCount: 2 });
  expect(mockDb.rows('users').get('cust').followedPlaces).toEqual(['g1']);
  const copies = [...mockDb.rows('places').values()].filter((p) => p.circleId === res.body.circleId && p.globalPlaceId === 'g1');
  expect(copies).toHaveLength(1);
  // Again: idempotent, one copy
  const again = await call(ctl.followPlace, 'g1');
  expect(again.body).toMatchObject({ following: true, followersCount: 2, circleId: res.body.circleId });
  expect([...mockDb.rows('places').values()].filter((p) => p.globalPlaceId === 'g1' && !p.deletedAt)).toHaveLength(1);
});

test('the bell needs a follow; unfollowing takes the copy and the bell away', async () => {
  const off = await call(ctl.turnOnPlaceAlerts, 'g1');
  expect(off.statusCode).toBe(409);
  expect(off.body).toEqual({ success: false, message: 'Follow this place first to get its alerts' });

  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  await call(ctl.followPlace, 'g1');
  log.mockRestore();
  const on = await call(ctl.turnOnPlaceAlerts, 'g1');
  expect(on.body).toEqual({ success: true, globalPlaceId: 'g1', alertsOn: true, alertFollowersCount: 1 });

  const res = await call(ctl.unfollowPlace, 'g1');
  expect(res.body).toEqual({ success: true, following: false, followersCount: 1, globalPlaceId: 'g1' });
  expect(mockDb.rows('globalPlaces').get('g1')).toMatchObject({ followers: ['other'], alertFollowerIds: [] });
  expect([...mockDb.rows('places').values()].filter((p) => p.globalPlaceId === 'g1' && !p.deletedAt)).toHaveLength(0);
});

test('an unknown place is a 404', async () => {
  const res = await call(ctl.followPlace, 'nope');
  expect(res.statusCode).toBe(404);
  expect(res.body).toEqual({ success: false, message: 'Place not found' });
});

test('followers: test accounts are neither listed nor counted (2026-12-08)', async () => {
  await put('users', 'other', { displayName: 'Other' });
  await put('users', 'tester', { displayName: 'Tester', email: 'tester160@favcircles.com', isTestAccount: true });
  await put('globalPlaces', 'g1', { name: 'KnightATV', followers: ['other', 'tester'], photos: [] });
  const res = await call(ctl.getPlaceFollowers, 'g1');
  expect(res.body.followers.map((f) => f.id)).toEqual(['other']);
  expect(res.body.followersCount).toBe(1);
});
