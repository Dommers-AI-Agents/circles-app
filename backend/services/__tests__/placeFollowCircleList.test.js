// Following a place puts its save on the circle's own list too (Wes,
// 2026-12-04: ChatGPT read "Places I Follow" as 11 places and an empty list).
// Readers that load many circles at once go by circle.places.
const { FakeFirestore, FakeFieldValue: MockFieldValue } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb, FieldValue: MockFieldValue }));
jest.mock('../globalPlaceResolver', () => ({ resolveGlobalPlace: jest.fn(), ensureGlobalPlaceLink: jest.fn() }));

const follow = require('../placeFollowService');

const circleDoc = async () => (await mockDb.collection('circles').doc('c1').get()).data();
const GLOBAL = { name: 'Sal’s Bakery', address: '1 Elm St', category: 'bakery', photos: [] };

beforeEach(async () => {
  for (const c of ['circles', 'places']) mockDb.rows(c).clear();
  await mockDb.collection('circles').doc('c1').set({ owner: 'u1', name: 'Places I Follow', isFollowedPlacesCircle: true, places: [], placesCount: 0 });
});

test('a new follow is on the circle\'s list and in its count', async () => {
  const id = await follow.addPlaceToFollowCircle({ id: 'c1' }, { id: 'g1' }, GLOBAL, 'u1');
  expect(await circleDoc()).toMatchObject({ places: [id], placesCount: 1 });
  // again: nothing doubles
  expect(await follow.addPlaceToFollowCircle({ id: 'c1' }, { id: 'g1' }, GLOBAL, 'u1')).toBe(id);
  expect(await circleDoc()).toMatchObject({ places: [id], placesCount: 1 });
});

test('following again after unfollowing restores the same save and lists it', async () => {
  const id = await follow.addPlaceToFollowCircle({ id: 'c1' }, { id: 'g1' }, GLOBAL, 'u1');
  await mockDb.collection('places').doc(id).update({ deletedAt: '2026-12-01T00:00:00.000Z' });
  await mockDb.collection('circles').doc('c1').update({ places: [], placesCount: 0 });
  expect(await follow.addPlaceToFollowCircle({ id: 'c1' }, { id: 'g1' }, GLOBAL, 'u1')).toBe(id);
  expect(await circleDoc()).toMatchObject({ places: [id], placesCount: 1 });
});
