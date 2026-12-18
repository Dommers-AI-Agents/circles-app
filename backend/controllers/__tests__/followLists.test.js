// GET /api/users/:id/followers and /following: each person as a rich card
// (Wes, 2026-12-08: "all screen views are pretty and rich"): their city,
// place count, whether they follow you back and your connection with them.
// A hidden city stays hidden, and their settings never leave the server.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  admin: { firestore: { FieldPath: { documentId: () => '__name__' } } },
  getFirestore: () => mockDb,
  getMessaging: () => ({}),
  getStorage: () => ({ bucket: () => ({}) }),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));
jest.mock('../../services/userStatsCache', () => ({
  getPlaceCountMap: jest.fn(async () => new Map([
    ['sal', { placesCount: 42, circlesCount: 3 }],
    ['ann', { placesCount: 7, circlesCount: 1 }]
  ]))
}));

const { getUserFollowers, getUserFollowing } = require('../users/followController');

const put = (col, id, data) => mockDb.collection(col).doc(id).set(data);
const call = async (handler, id, uid) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  const next = jest.fn();
  await handler({ params: { id }, user: { uid } }, res, next);
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return res;
};

beforeEach(async () => {
  for (const name of ['users', 'connections', 'places']) mockDb.rows(name).clear();
  await put('users', 'wes', { displayName: 'Wes', followers: ['sal', 'ann', 'tester'], following: ['sal', 'bo'] });
  await put('users', 'sal', { displayName: 'Sal', location: 'Charlotte, NC', bio: 'Coffee first',
    followers: ['wes'], following: ['wes'], preferences: { showLocation: true } });
  await put('users', 'ann', { displayName: 'Ann', location: 'Raleigh, NC', following: ['wes'],
    preferences: { showLocation: false }, assumedLocation: { city: 'Raleigh, NC', latitude: 35.7, longitude: -78.6, updatedAt: new Date().toISOString() } });
  await put('users', 'bo', { displayName: 'Bo', followers: ['wes'] });
  await put('users', 'tester', { displayName: 'Tester', email: 'tester160@favcircles.com', isTestAccount: true });
  await put('connections', 'c1', { userId: 'wes', connectedUserId: 'sal', status: 'accepted' });
  // Bo's saves say where Bo is when Bo's profile doesn't
  await put('places', 'p1', { addedBy: 'bo', address: '1 Main St, Asheville, NC 28801, USA' });
});

test('your followers come with city, place count and where you stand', async () => {
  const res = await call(getUserFollowers, 'wes', 'wes');
  const byId = Object.fromEntries(res.body.followers.map((u) => [u.id, u]));
  expect(Object.keys(byId).sort()).toEqual(['ann', 'sal']);
  expect(byId.sal).toMatchObject({
    location: 'Charlotte, NC', placesCount: 42, isFollowing: true, followsYou: true, connectionStatus: 'accepted'
  });
  expect(byId.ann).toMatchObject({ location: null, placesCount: 7, isFollowing: false, connectionStatus: 'none' });
  for (const user of res.body.followers) {
    expect(user.preferences).toBeUndefined();
    expect(user.assumedLocation).toBeUndefined();
  }
});

test("someone else's followers say whether each one follows you", async () => {
  // Bo looks at Wes's followers: Sal and Ann; neither follows Bo
  const res = await call(getUserFollowers, 'wes', 'bo');
  expect(res.body.followers.every((u) => u.followsYou === false)).toBe(true);
  expect(res.body.followers.every((u) => u.isFollowing === false)).toBe(true);
});

test('following fills a missing city from their saves and drops the inputs', async () => {
  const res = await call(getUserFollowing, 'wes', 'wes');
  const byId = Object.fromEntries(res.body.following.map((u) => [u.id, u]));
  expect(byId.bo).toMatchObject({ location: 'Asheville, NC', placesCount: 0, followsYou: false });
  expect(byId.sal).toMatchObject({ location: 'Charlotte, NC', followsYou: true, connectionStatus: 'accepted' });
  for (const user of res.body.following) {
    expect(user.preferences).toBeUndefined();
    expect(user.assumedLocation).toBeUndefined();
  }
});

// Security audit 2026-12-18: the `email` key stays for the iPhone's decoder
// and is filled in only on the caller's own card.
test("nobody else's email is in a follow list", async () => {
  await put('users', 'sal', { displayName: 'Sal', email: 'sal@example.com', followers: ['wes'], following: ['wes'] });
  await put('users', 'wes', { displayName: 'Wes', email: 'wes@example.com', followers: ['sal'], following: ['sal'] });
  const followers = (await call(getUserFollowers, 'wes', 'wes')).body.followers;
  expect(followers.find((u) => u.id === 'sal').email).toBe('');
  const following = (await call(getUserFollowing, 'wes', 'wes')).body.following;
  expect(following.find((u) => u.id === 'sal').email).toBe('');
  // Your own card, in someone else's list, still says who you are
  const salsFollowers = (await call(getUserFollowers, 'sal', 'wes')).body.followers;
  expect(salsFollowers.find((u) => u.id === 'wes').email).toBe('wes@example.com');
});
