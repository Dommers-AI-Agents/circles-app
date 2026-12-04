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

// A shared workout's card lists what was done (Wes, 2026-12-04: "It's just blank blue")
describe('workout exercise lines', () => {
  const lines = require('../workoutActivityLines');
  const summary = {
    exercises: [
      { name: 'Bench Press', sets: 4, bestSet: '185 lb × 8', isPR: true }, { name: 'Row', sets: 3, bestSet: '135 lb × 10', isPR: false },
      { name: 'Incline Press', sets: 3, bestSet: '50 lb × 12' }, { name: 'Pull-Up', sets: 3, bestSet: '' },
      { name: 'Fly', sets: 2, bestSet: '25 lb × 15' }, { name: 'Shrug', sets: 2, bestSet: '75 lb × 20' }
    ],
    cardio: [{ name: 'Treadmill', minutes: 20, detail: '2.0 mi' }]
  };

  test('the first five in order, PRs marked, the rest counted; cardio after the lifts', () => {
    const out = lines.linesFor(summary);
    expect(out.workoutExercises).toEqual([
      { name: 'Bench Press', best: '185 lb × 8', pr: true }, { name: 'Row', best: '135 lb × 10', pr: false },
      { name: 'Incline Press', best: '50 lb × 12', pr: false }, { name: 'Pull-Up', best: null, pr: false }, { name: 'Fly', best: '25 lb × 15', pr: false }
    ]);
    expect(out.workoutMore).toBe(2);
    expect(lines.linesFor({ cardio: [{ name: 'Bike', minutes: 30 }] })).toEqual({ workoutExercises: [{ name: 'Bike', best: '30 min', pr: false }], workoutMore: 0 });
    expect(lines.linesFor(null)).toEqual({ workoutExercises: [], workoutMore: 0 });
  });

  test('the row stores them; other rows store none', async () => {
    const id = await createActivity('workout_shared', 'u1', 'workout', 'post1', 'Chest and Back', { workoutPostId: 'post1', ...lines.linesFor(summary), bogus: 1 });
    const meta = mockDb.rows('activities').get(id).metadata;
    expect(meta.workoutExercises).toHaveLength(5);
    expect(meta.workoutExercises[0]).toEqual({ name: 'Bench Press', best: '185 lb × 8', pr: true });
    expect(meta.workoutMore).toBe(2);
    const plain = await createActivity('check_in', 'u1', 'place', 'p1', 'Sal’s', {});
    expect(mockDb.rows('activities').get(plain).metadata).toMatchObject({ workoutExercises: null, workoutMore: 0 });
  });

  test('a row written before this gets its post’s lines when read; rows that have them, and other rows, are left alone', () => {
    const posts = new Map([['post1', { summary }]]);
    const old = { type: 'workout_shared', metadata: { workoutPostId: 'post1', workoutDetail: '6 exercises' } };
    expect(lines.withLines(old, posts).metadata).toMatchObject({ workoutDetail: '6 exercises', workoutMore: 2 });
    expect(lines.withLines(old, posts).metadata.workoutExercises).toHaveLength(5);
    const has = { type: 'workout_shared', metadata: { workoutPostId: 'post1', workoutExercises: [{ name: 'Squat' }] } };
    expect(lines.withLines(has, posts)).toBe(has);
    const gone = { type: 'workout_shared', metadata: { workoutPostId: 'nope' } };
    expect(lines.withLines(gone, posts)).toBe(gone);
    expect(lines.wantsLines({ type: 'check_in', metadata: {} })).toBe(false);
  });
});
