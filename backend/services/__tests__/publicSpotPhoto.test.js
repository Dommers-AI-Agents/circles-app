// A dropped pin with no photo gets the nearest natural place's own public
// photo (Wes, 2026-12-03). No network: fetch is faked.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));

const { pickPhoto, findNearbyPhoto, attachPublicPhoto } = require('../publicSpotPhoto');

const imageReply = (over = {}) => ({ query: { pages: { 1: { title: 'File:LakeNorman.jpg', imageinfo: [{
  mime: 'image/jpeg', width: 2000, height: 1300, thumburl: 'https://up/LakeNorman.jpg', descriptionurl: 'https://commons/LakeNorman',
  extmetadata: { LicenseShortName: { value: 'CC BY-SA 3.0' }, Artist: { value: '<a href="x">Prince Grobhelm</a>' } }, ...over
}] } } } });

const fakeFetch = (replies) => jest.fn(async (url) => {
  const key = Object.keys(replies).find((k) => url.includes(k));
  return { ok: !!key, json: async () => replies[key] };
});

beforeEach(() => { for (const col of mockDb.collections.values()) col.store.docs.clear(); });

test('pickPhoto keeps a wide JPEG with a reusable license and credits it', () => {
  expect(pickPhoto(imageReply())).toEqual({
    url: 'https://up/LakeNorman.jpg', pageUrl: 'https://commons/LakeNorman',
    credit: 'Prince Grobhelm · CC BY-SA 3.0 · Wikimedia Commons'
  });
  expect(pickPhoto(imageReply({ extmetadata: { LicenseShortName: { value: 'All rights reserved' } } }))).toBeNull();
  expect(pickPhoto(imageReply({ mime: 'image/png' }))).toBeNull();
  expect(pickPhoto(imageReply({ width: 400 }))).toBeNull();
  expect(pickPhoto(imageReply({ extmetadata: { LicenseShortName: { value: 'Public domain' } } })).credit).toBe('Public domain · Wikimedia Commons');
});

test('findNearbyPhoto takes the nearest lake, river or forest, never a landmark or town', async () => {
  const fetchImpl = fakeFetch({
    'list=geosearch': { query: { geosearch: [
      { title: 'McGuire Nuclear Station', type: 'landmark', dist: 900 },
      { title: 'Cornelius, North Carolina', type: null, dist: 1000 },
      { title: 'Lake Norman', type: 'waterbody', dist: 2612 }
    ] } },
    'prop=pageimages': { query: { pages: { 9: { title: 'Lake Norman', pageimage: 'LakeNorman.jpg' } } } },
    'File%3ALakeNorman.jpg': imageReply()
  });
  const photo = await findNearbyPhoto(35.46, -80.93, { fetchImpl });
  expect(photo).toMatchObject({ url: 'https://up/LakeNorman.jpg', placeName: 'Lake Norman', dist: 2612 });
  expect(fetchImpl.mock.calls.some(([u]) => u.includes('McGuire'))).toBe(false);
  expect(fetchImpl.mock.calls[0][1].headers['User-Agent']).toMatch(/FavCircles/);

  const nothingNatural = fakeFetch({ 'list=geosearch': { query: { geosearch: [{ title: 'Uptown', type: 'city', dist: 10 }] } } });
  expect(await findNearbyPhoto(35.2, -80.8, { fetchImpl: nothingNatural })).toBeNull();
});

test('attachPublicPhoto fills a photo-less pin venue once, credited, and leaves photos alone', async () => {
  const found = { url: 'https://up/LakeNorman.jpg', pageUrl: 'https://commons/LakeNorman', credit: 'Prince Grobhelm · CC BY-SA 3.0 · Wikimedia Commons' };
  const finder = jest.fn().mockResolvedValue(found);
  mockDb.collection('globalPlaces').doc('v1').set({ name: 'Big Bass Cove' });
  const save = { name: 'Big Bass Cove', location: { type: 'Point', coordinates: [-80.93, 35.46] } };

  const photo = await attachPublicPhoto('v1', save, { findNearbyPhoto: finder });
  expect(finder).toHaveBeenCalledWith(35.46, -80.93);
  expect(photo).toMatchObject({ url: found.url, uploadedBy: null, uploadedByName: found.credit, source: 'wikimedia_commons', sourcePageUrl: found.pageUrl });
  expect((await mockDb.collection('globalPlaces').doc('v1').get()).data().photos).toHaveLength(1);

  // Already has one (theirs or ours): nothing more
  expect(await attachPublicPhoto('v1', save, { findNearbyPhoto: finder })).toBeNull();
  // The saver added their own photo: nothing
  mockDb.collection('globalPlaces').doc('v2').set({ name: 'Crappie Brush Pile' });
  expect(await attachPublicPhoto('v2', { ...save, photos: ['https://mine.jpg'] }, { findNearbyPhoto: finder })).toBeNull();
  expect(finder).toHaveBeenCalledTimes(1);
});
