// "Add my photos to the place I already saved" (2026-12-19): own saves near
// each photo spot, nearest first.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));
const { nearestPerSpot, cleanSpots, ownSavesNearSpots } = require('../photoSpotSaves');
const geofire = require('geofire-common');

const at = (lat, lng) => ({ type: 'Point', coordinates: [lng, lat] });

test('spots are checked and kept in order; a bad one answers empty', () => {
  expect(() => cleanSpots([])).toThrow();
  expect(cleanSpots([{ lat: 40.4, lng: -3.7 }, { lat: 'x' }, { lat: 0, lng: 0 }])).toEqual([{ lat: 40.4, lng: -3.7 }, null, null]);
  expect(cleanSpots(new Array(30).fill({ lat: 1, lng: 1 }))).toHaveLength(20);
});

test('each spot gets the saves within a short walk, nearest first, with their circle', () => {
  const saves = [
    { id: 'far', name: 'Far', location: at(40.4200, -3.7035), circleId: 'c1' },
    { id: 'next', name: 'Café', location: at(40.4170, -3.7036), circleId: 'c2' },
    { id: 'on', name: 'Puerta del Sol', location: at(40.41691, -3.70351), circleId: 'c1' }
  ];
  const got = nearestPerSpot([{ lat: 40.4169, lng: -3.7035 }, null], saves, new Map([['c1', 'Spain'], ['c2', 'Coffee']]));
  expect(got[0].map((s) => s.id)).toEqual(['on', 'next']);
  expect(got[0][0]).toMatchObject({ circleName: 'Spain', meters: 1 });
  expect(got[1]).toEqual([]);
});

test('only the person\'s own live saves are read and returned', async () => {
  const db = mockDb;
  const put = (id, uid, lat, lng, extra = {}) => db.collection('places').doc(id).set({
    name: id, addedBy: uid, location: at(lat, lng), geohash: geofire.geohashForLocation([lat, lng]), circleId: 'c1', ...extra });
  db.collection('circles').doc('c1').set({ name: 'Spain' });
  put('mine', 'me', 40.41691, -3.70351);
  put('trashed', 'me', 40.41692, -3.70352, { deletedAt: '2026-12-01' });
  put('theirs', 'other', 40.41691, -3.70351);
  const got = await ownSavesNearSpots('me', [{ lat: 40.4169, lng: -3.7035 }], { db });
  expect(got[0].map((s) => s.id)).toEqual(['mine']);
  expect(got[0][0].circleName).toBe('Spain');
});
