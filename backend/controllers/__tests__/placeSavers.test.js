// GET /api/places/:id/savers: who saved this place. Test and App Review
// accounts are never listed or counted, except to themselves (Wes,
// 2026-12-08: "why is this tester showing up in the app?").
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  getFirestore: () => mockDb,
  getStorage: () => ({ bucket: () => ({}) }),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));
jest.mock('../../services/notificationService', () => ({ sendToUser: jest.fn(async () => ({ success: true })) }));
jest.mock('../../utils/networkAccess', () => ({
  ...jest.requireActual('../../utils/networkAccess'),
  getInnerCircleGrantorLists: jest.fn(async () => [])
}));

const ctl = require('../places/placeSocialController');

const put = (col, id, data) => mockDb.collection(col).doc(id).set(data);
const call = async (id, uid) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  const next = jest.fn();
  await ctl.getPlaceSavers({ params: { id }, user: { uid } }, res, next);
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return res;
};

beforeEach(async () => {
  for (const name of ['places', 'circles', 'users', 'connections', 'globalPlaces']) mockDb.rows(name).clear();
  await put('users', 'wes', { displayName: 'Wes', email: 'wes@example.com' });
  await put('users', 'sal', { displayName: 'Sal', email: 'sal@example.com' });
  await put('users', 'tester', { displayName: 'Tester', email: 'tester160@favcircles.com', isTestAccount: true });
  await put('circles', 'cw', { owner: 'wes', privacy: 'public', name: 'Road trips' });
  await put('circles', 'cs', { owner: 'sal', privacy: 'public', name: 'Coffee' });
  await put('circles', 'ct', { owner: 'tester', privacy: 'public', name: 'Clip saves' });
  await put('places', 'pw', { addedBy: 'wes', circleId: 'cw', globalPlaceId: 'g1', name: 'Wooden Robot', deletedAt: null });
  await put('places', 'ps', { addedBy: 'sal', circleId: 'cs', globalPlaceId: 'g1', name: 'Wooden Robot', deletedAt: null,
    createdAt: '2026-10-01T12:00:00.000Z', userRating: 9, userRatedAt: '2026-10-02T12:00:00.000Z', ownPhotoUrl: 'https://img.example/sal.jpg' });
  await put('places', 'ps2', { addedBy: 'sal', circleId: 'cprivate', globalPlaceId: 'g1', name: 'Wooden Robot', deletedAt: null,
    createdAt: '2026-09-01T12:00:00.000Z', userRating: 3, userRatedAt: '2026-11-01T12:00:00.000Z', ownPhotoUrl: 'https://img.example/secret.jpg' });
  await put('circles', 'cprivate', { owner: 'sal', privacy: 'private', name: 'Secret list' });
  await put('places', 'pt', { addedBy: 'tester', circleId: 'ct', globalPlaceId: 'g1', name: 'Wooden Robot', deletedAt: null });
});

test('a test account is neither listed nor counted', async () => {
  const res = await call('pw', 'wes');
  expect(res.body.savers.map((s) => s._id).sort()).toEqual(['sal', 'wes']);
  expect(res.body.totalCount).toBe(2);
});

test('the test account still sees its own save', async () => {
  const res = await call('pt', 'tester');
  expect(res.body.savers.map((s) => s._id).sort()).toEqual(['sal', 'tester', 'wes']);
});

test('each saver comes with what their visible saves say, never their private ones', async () => {
  const res = await call('pw', 'wes');
  const sal = res.body.savers.find((s) => s._id === 'sal');
  expect(sal).toMatchObject({
    circles: [{ id: 'cs', name: 'Coffee' }],
    savedAt: '2026-10-01T12:00:00.000Z',
    rating: 9,
    photoUrl: 'https://img.example/sal.jpg'
  });
  expect(sal.preferences).toBeUndefined();
  expect(sal.assumedLocation).toBeUndefined();
  // You first
  expect(res.body.savers[0]._id).toBe('wes');
  expect(res.body.place).toEqual({ name: 'Wooden Robot', photoUrl: null });
});

// A place page opened from the catalog carries the venue id (Wes, 2026-12-09:
// Babaloo's "Added by a connection" answered "Place not found")
test('the venue id lists the same savers as a save id', async () => {
  await put('globalPlaces', 'g1', { name: 'Wooden Robot' });
  const res = await call('g1', 'wes');
  expect(res.statusCode).toBe(200);
  expect(res.body.savers.map((s) => s._id).sort()).toEqual(['sal', 'wes']);
  expect(res.body.place.name).toBe('Wooden Robot');
});

test('an id that is neither a save nor a venue is still not found', async () => {
  const res = await call('nope', 'wes');
  expect(res.statusCode).toBe(404);
});
