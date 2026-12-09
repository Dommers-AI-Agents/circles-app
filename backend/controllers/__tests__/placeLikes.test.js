// GET /api/places/:id/likes: who liked this place, as the same rich card
// Saved by gives (Wes, 2026-12-08: "all screen views are pretty and rich"):
// their tie to you, place count and city, you first, then your network.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  getFirestore: () => mockDb,
  getStorage: () => ({ bucket: () => ({}) }),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));
jest.mock('../../services/notificationService', () => ({ sendToUser: jest.fn(async () => ({ success: true })) }));
jest.mock('../../services/userStatsCache', () => ({
  getPlaceCountMap: jest.fn(async () => new Map([['sal', { placesCount: 42, circlesCount: 3 }]]))
}));

const ctl = require('../places/placeSocialController');

const put = (col, id, data) => mockDb.collection(col).doc(id).set(data);
const call = async (handler, id, uid) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  const next = jest.fn();
  await ctl[handler]({ params: { id }, user: { uid } }, res, next);
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return res;
};

beforeEach(async () => {
  for (const name of ['places', 'circles', 'users', 'connections', 'globalPlaces']) mockDb.rows(name).clear();
  await put('users', 'wes', { displayName: 'Wes', following: ['ann'] });
  await put('users', 'sal', { displayName: 'Sal', bio: 'Coffee first', location: 'Charlotte, NC',
    preferences: { showLocation: true } });
  await put('users', 'ann', { displayName: 'Ann', location: 'Raleigh, NC', preferences: { showLocation: false } });
  await put('users', 'tester', { displayName: 'Tester', email: 'tester160@favcircles.com', isTestAccount: true });
  await put('connections', 'c1', { userId: 'sal', connectedUserId: 'wes', status: 'accepted' });
  await put('circles', 'cw', { owner: 'wes', privacy: 'public', name: 'Road trips' });
  await put('places', 'pw', { addedBy: 'wes', circleId: 'cw', globalPlaceId: 'g1', name: 'Wooden Robot' });
  await put('globalPlaces', 'g1', { name: 'Wooden Robot', likes: ['ann', 'tester', 'sal', 'x.wes.y'] });
});

test('likers come as rich cards: you, then your network, then the rest', async () => {
  const res = await call('getPlaceLikes', 'pw', 'wes');
  expect(res.body.likes.map((u) => u._id)).toEqual(['wes', 'sal', 'ann']);
  expect(res.body.count).toBe(3);
  expect(res.body.likes[0]).toMatchObject({ connectionStatus: 'self' });
  expect(res.body.likes[1]).toMatchObject({
    displayName: 'Sal', bio: 'Coffee first', connectionStatus: 'accepted',
    isFollowing: false, placesCount: 42, city: 'Charlotte, NC'
  });
  expect(res.body.likes[2]).toMatchObject({ connectionStatus: 'none', isFollowing: true, placesCount: 0 });
  expect(res.body.place).toEqual({ name: 'Wooden Robot', photoUrl: null });
});

test('a liker who hid their city shows none, and their settings never leave', async () => {
  const res = await call('getPlaceLikes', 'pw', 'wes');
  const ann = res.body.likes.find((u) => u._id === 'ann');
  expect(ann.city).toBeNull();
  for (const liker of res.body.likes) {
    expect(liker.location).toBeUndefined();
    expect(liker.preferences).toBeUndefined();
    expect(liker.assumedLocation).toBeUndefined();
  }
});

test('a test account is not listed, except to itself', async () => {
  expect((await call('getPlaceLikes', 'pw', 'wes')).body.likes.map((u) => u._id)).not.toContain('tester');
  expect((await call('getPlaceLikes', 'pw', 'tester')).body.likes.map((u) => u._id)).toContain('tester');
});

test('no likes still names the place', async () => {
  await put('globalPlaces', 'g1', { name: 'Wooden Robot', likes: [] });
  const res = await call('getPlaceLikes', 'pw', 'wes');
  expect(res.body).toEqual({ success: true, likes: [], count: 0, place: { name: 'Wooden Robot', photoUrl: null } });
});

test('Saved by keeps its card after sharing the helpers', async () => {
  await put('places', 'ps', { addedBy: 'sal', circleId: 'cs', globalPlaceId: 'g1', name: 'Wooden Robot',
    createdAt: '2026-10-01T12:00:00.000Z' });
  await put('circles', 'cs', { owner: 'sal', privacy: 'public', name: 'Coffee' });
  const res = await call('getPlaceSavers', 'pw', 'wes');
  expect(res.body.savers.map((s) => s._id)).toEqual(['wes', 'sal']);
  const sal = res.body.savers[1];
  expect(sal).toMatchObject({
    connectionStatus: 'accepted', isFollowing: false, placesCount: 42, city: 'Charlotte, NC',
    circles: [{ id: 'cs', name: 'Coffee' }], savedAt: '2026-10-01T12:00:00.000Z'
  });
  expect(sal.preferences).toBeUndefined();
  expect(sal.location).toBeUndefined();
});

// A place page opened from the catalog carries the venue id (Wes, 2026-12-09)
test('the venue id gives the same likers as a save id', async () => {
  const res = await call('getPlaceLikes', 'g1', 'wes');
  expect(res.statusCode).toBe(200);
  expect(res.body.likes.map((u) => u._id)).toEqual(['wes', 'sal', 'ann']);
});
