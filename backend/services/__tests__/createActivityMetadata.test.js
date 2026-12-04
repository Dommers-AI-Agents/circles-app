// The activity row keeps the fields the feed renders from (2026-11-16: the
// moment's clip URL, so the Activity feed can loop it inline).
const { FakeFirestore, FakeFieldValue: MockFieldValue } = require('../../__fixtures__/fakeFirestore');

const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  getFirestore: () => mockDb,
  FieldValue: MockFieldValue,
  admin: { firestore: { FieldValue: { serverTimestamp: () => 'now' } } }
}));
jest.mock('../activity/hiddenPlaceGate', () => ({ isAboutHiddenVenue: async () => false }));

const { createActivity } = require('../activity/createActivity');

test('a moment row carries its clip, thumbnail and content type; unknown keys are dropped', async () => {
  const id = await createActivity('video_uploaded', 'u1', 'place_video', 'v1', 'Sal’s', {
    videoThumbnail: 'https://x/t.jpg', videoUrl: 'https://x/c.mp4', contentType: 'video', placeId: 'p1', bogus: 'no'
  });
  expect(id).toBeTruthy();
  const row = mockDb.rows('activities').get(id);
  expect(row.metadata).toMatchObject({ videoThumbnail: 'https://x/t.jpg', videoUrl: 'https://x/c.mp4', contentType: 'video', placeId: 'p1' });
  expect(row.metadata.bogus).toBeUndefined();
  // Rows without a clip say so plainly
  const plain = await createActivity('check_in', 'u1', 'place', 'p1', 'Sal’s', { placePhoto: 'https://x/p.jpg', latitude: 35.2, longitude: -80.8 });
  expect(mockDb.rows('activities').get(plain).metadata).toMatchObject({ videoUrl: null, placePhoto: 'https://x/p.jpg', latitude: 35.2, longitude: -80.8 });
});

// A workout with no gym photo shows a weight room, not a blank card (Wes, 2026-12-04)
describe('workout stock photo', () => {
  const fs = require('fs');
  const path = require('path');
  const { COUNT, stockPhotoFor, withStockPhoto } = require('../workoutStockPhoto');

  test('one of the shipped photos, the same one every time for a workout', () => {
    const url = stockPhotoFor('u1_1793095974000');
    expect(url).toMatch(/^https:\/\/api\.favcircles\.com\/public\/activity\/workout-[1-3]\.jpg$/);
    expect(stockPhotoFor('u1_1793095974000')).toBe(url);
    const used = new Set(Array.from({ length: 60 }, (_, i) => stockPhotoFor(`u1_${1793000000000 + i * 86400000}`)));
    expect(used.size).toBe(COUNT);
    for (let n = 1; n <= COUNT; n += 1) expect(fs.existsSync(path.join(__dirname, '../../public/activity', `workout-${n}.jpg`))).toBe(true);
  });

  test('only a pictureless shared workout is given one', () => {
    const bare = { type: 'workout_shared', metadata: { workoutPostId: 'p1', workoutDetail: '6 exercises' } };
    expect(withStockPhoto(bare).metadata).toEqual({ workoutPostId: 'p1', workoutDetail: '6 exercises', placePhoto: stockPhotoFor('p1') });
    const gym = { type: 'workout_shared', metadata: { workoutPostId: 'p1', placePhoto: 'https://x/ymca.jpg' } };
    expect(withStockPhoto(gym)).toBe(gym);
    const checkIn = { type: 'check_in', metadata: {} };
    expect(withStockPhoto(checkIn)).toBe(checkIn);
  });
});
