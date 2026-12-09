// Tapping a place in search makes it a venue (Wes, 2026-12-09: "If someone
// searches for a place and taps it, we should look the place up and save it
// as a global place even if it's not saved")
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  getFirestore: () => mockDb,
  getStorage: () => ({ bucket: () => ({}) }),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));

const { lookupVenue, claimKey } = require('../venueLookupService');

const venues = () => mockDb.collection('globalPlaces');
const BABALOO = { name: 'Babaloo Coffee Club', address: '1425 Winnifred St, Charlotte, NC', lat: 35.21754, lng: -80.85633, appleMatched: true, applePoiCategory: 'MKPOICategoryCafe' };

let n = 0;
function fakes(extra = {}) {
  const calls = { google: 0, created: 0, photos: [] };
  const o = {
    db: mockDb,
    now: () => new Date('2026-12-09T19:00:00Z'),
    findVenueByGooglePlaceId: async (gid) => {
      const snap = await venues().where('googlePlaceId', '==', gid).get();
      return snap.docs.find((doc) => !doc.data().deletedAt) || null;
    },
    findCanonicalByNameAndLocation: async (name) => {
      const snap = await venues().where('name', '==', name).get();
      return snap.docs.find((doc) => !doc.data().deletedAt) || null;
    },
    createGlobalPlaceFromDetails: async (details) => {
      calls.created++;
      const id = `v${++n}`;
      await venues().doc(id).set({ name: details.name, address: details.address, location: details.location, photos: [] });
      return { resolvedId: id };
    },
    enrichSaveFromGoogle: async (placeData) => {
      calls.google++;
      placeData.googlePlaceId = 'ChIJbabaloo';
      placeData.photos = ['https://storage.example/babaloo.jpg'];
      const bare = await o.findCanonicalByNameAndLocation(placeData.name);
      const holder = await o.findVenueByGooglePlaceId('ChIJbabaloo');
      if (bare && !holder) await bare.ref.update({ googlePlaceId: 'ChIJbabaloo', 'googleData.rating': 4.2 });
      return true;
    },
    appendPhoto: async (id, entry) => { calls.photos.push([id, entry.url]); },
    hasVisiblePhotos: (photos) => Array.isArray(photos) && photos.length > 0,
    ...extra
  };
  return { o, calls };
}

beforeEach(() => {
  mockDb.rows('globalPlaces').clear();
  mockDb.rows('venueLookupClaims').clear();
});

test('a place new to us becomes a venue filled from Google, photo and all', async () => {
  const { o, calls } = fakes();
  const result = await lookupVenue(BABALOO, o);
  expect(result.created).toBe(true);
  const venue = (await venues().doc(result.globalPlaceId).get()).data();
  expect(venue.googlePlaceId).toBe('ChIJbabaloo');
  expect(venue.googleLookupAt).toBeTruthy();
  expect(calls.photos).toEqual([[result.globalPlaceId, 'https://storage.example/babaloo.jpg']]);
  expect(calls.google).toBe(1);
});

test('a venue we have with Google data costs nothing', async () => {
  await venues().doc('known').set({ name: 'Babaloo Coffee Club', googlePlaceId: 'ChIJbabaloo' });
  const { o, calls } = fakes();
  expect(await lookupVenue(BABALOO, o)).toEqual({ globalPlaceId: 'known', created: false });
  expect(calls.google).toBe(0);
  expect(calls.created).toBe(0);
});

test('a bare venue is filled once, then not tried again for a month', async () => {
  await venues().doc('bare').set({ name: 'Babaloo Coffee Club', photos: [] });
  const { o, calls } = fakes({ enrichSaveFromGoogle: async () => { calls.google++; return false; } });
  expect((await lookupVenue(BABALOO, o)).globalPlaceId).toBe('bare');
  expect((await lookupVenue(BABALOO, o)).globalPlaceId).toBe('bare');
  expect(calls.google).toBe(1);
});

test('two taps at once make one venue', async () => {
  const { o, calls } = fakes();
  const [a, b] = await Promise.all([lookupVenue(BABALOO, o), lookupVenue(BABALOO, o)]);
  expect(a.globalPlaceId).toBe(b.globalPlaceId);
  expect(calls.created).toBe(1);
});

test('when Google says another record holds the listing, that record is the venue', async () => {
  await venues().doc('holder').set({ name: 'Babaloo Coffee Club & Bakery', googlePlaceId: 'ChIJbabaloo' });
  const { o } = fakes();
  const result = await lookupVenue(BABALOO, o);
  expect(result.globalPlaceId).toBe('holder');
  const minted = (await venues().where('mergedInto', '==', 'holder').get()).docs;
  expect(minted).toHaveLength(1);
  expect(minted[0].data().deletedAt).toBeTruthy();
});

test('a typed name or a missing location is refused', async () => {
  const { o } = fakes();
  await expect(lookupVenue({ name: 'My backyard', lat: 35.2, lng: -80.8 }, o)).rejects.toMatchObject({ status: 400 });
  await expect(lookupVenue({ name: 'Babaloo', appleMatched: true }, o)).rejects.toMatchObject({ status: 400 });
});

test('the claim key ignores case and punctuation but not the block', () => {
  const at = { type: 'Point', coordinates: [-80.85633, 35.21754] };
  expect(claimKey('Babaloo Coffee Club', at)).toBe(claimKey('babaloo coffee club!', at));
  expect(claimKey('Babaloo Coffee Club', at)).not.toBe(claimKey('Babaloo Coffee Club', { type: 'Point', coordinates: [-80.9, 35.3] }));
});
