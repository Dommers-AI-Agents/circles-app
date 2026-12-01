jest.mock('../../config/firebase', () => ({ getFirestore: () => ({}) }));

const { firstPhotoUrl, venuePhotoUrl, placePictureUrl } = require('../placePhoto');

const storage = (name) => `https://firebasestorage.googleapis.com/v0/b/app/o/${name}.jpg?alt=media`;
const google = 'https://maps.googleapis.com/maps/api/place/photo?photoreference=abc&key=k';

describe('firstPhotoUrl', () => {
  test('reads bare URL strings (save records)', () => {
    expect(firstPhotoUrl([storage('a'), storage('b')])).toBe(storage('a'));
  });

  test('reads attributed photo objects (venue records) — the Walmart case', () => {
    expect(firstPhotoUrl([{ id: 'p1', url: storage('a'), uploadedBy: 'u1' }])).toBe(storage('a'));
  });

  test('skips raw Google Places URLs, which bill per render', () => {
    expect(firstPhotoUrl([google, { url: google }, storage('c')])).toBe(storage('c'));
    expect(firstPhotoUrl([google])).toBeNull();
  });

  test('empty, missing or malformed → null', () => {
    expect(firstPhotoUrl([])).toBeNull();
    expect(firstPhotoUrl(undefined)).toBeNull();
    expect(firstPhotoUrl([null, {}, { url: 7 }, ''])).toBeNull();
  });
});

describe('venuePhotoUrl', () => {
  test('the cover photo comes first', () => {
    expect(venuePhotoUrl({ coverPhotoUrl: storage('cover'), photos: [{ url: storage('a') }] })).toBe(storage('cover'));
  });

  test('falls back to the first usable photo', () => {
    expect(venuePhotoUrl({ coverPhotoUrl: google, photos: [{ url: storage('a') }] })).toBe(storage('a'));
    expect(venuePhotoUrl({ photos: [{ url: storage('a') }] })).toBe(storage('a'));
  });

  test('no venue or nothing usable → null', () => {
    expect(venuePhotoUrl(null)).toBeNull();
    expect(venuePhotoUrl({ photos: [] })).toBeNull();
  });
});

describe('placePictureUrl: a place is pictured by its cover (Wes, 2026-12-01)', () => {
  const stale = storage('removed-long-ago');
  const cover = storage('cover');

  test('the cover wins over a photo left on the save (the Wooden Robot check-in)', () => {
    const save = { photos: [stale, cover] };
    const venue = { coverPhotoUrl: cover, photos: [{ id: 'p1', url: cover }, { id: 'p2', url: storage('other') }] };
    expect(placePictureUrl({ save, venue })).toBe(cover);
  });

  test('no cover set: the first photo everyone may see, never a removed or private one', () => {
    const venue = { photos: [
      { id: 'gone', url: storage('gone'), removedAt: '2026-10-17T00:00:00.000Z' },
      { id: 'mine', url: storage('private'), private: true, uploadedBy: 'u1' },
      { id: 'ok', url: storage('ok') }
    ] };
    expect(placePictureUrl({ save: { photos: [stale] }, venue })).toBe(storage('ok'));
  });

  test("the save's own photo is the last resort, for a venue with no picture", () => {
    expect(placePictureUrl({ save: { photos: [stale] }, venue: { photos: [] } })).toBe(stale);
    expect(placePictureUrl({ save: { photos: [stale] }, venue: null })).toBe(stale);
  });

  test('nothing anywhere → null', () => {
    expect(placePictureUrl({ save: { photos: [] }, venue: null })).toBeNull();
    expect(placePictureUrl()).toBeNull();
  });
});
