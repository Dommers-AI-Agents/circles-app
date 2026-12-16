const { storageBucketName, PRODUCTION_BUCKET } = require('../storageBucket');

test('the configured bucket wins', () => {
  expect(storageBucketName({ FIREBASE_STORAGE_BUCKET: 'b.example', FIREBASE_PROJECT_ID: 'p' })).toBe('b.example');
});

test('without one, the project\'s own default bucket: never another project\'s', () => {
  expect(storageBucketName({ FIREBASE_PROJECT_ID: 'fc-staging-1' })).toBe('fc-staging-1.firebasestorage.app');
});

test('with nothing configured, the name it always fell back to', () => {
  expect(storageBucketName({})).toBe(PRODUCTION_BUCKET);
});

test('moment deletion reads its bucket from configuration', () => {
  const saved = { b: process.env.FIREBASE_STORAGE_BUCKET, p: process.env.FIREBASE_PROJECT_ID };
  delete process.env.FIREBASE_STORAGE_BUCKET;
  process.env.FIREBASE_PROJECT_ID = 'fc-staging-1';
  try {
    const { storagePathFromUrl } = require('../../services/momentDeletion');
    expect(storagePathFromUrl('https://firebasestorage.googleapis.com/v0/b/fc-staging-1.firebasestorage.app/o/videos%2Fu1%2Fa.mp4?alt=media')).toBe('videos/u1/a.mp4');
    expect(storagePathFromUrl(`https://firebasestorage.googleapis.com/v0/b/${PRODUCTION_BUCKET}/o/videos%2Fu1%2Fa.mp4?alt=media`)).toBeNull();
  } finally {
    if (saved.b === undefined) delete process.env.FIREBASE_STORAGE_BUCKET; else process.env.FIREBASE_STORAGE_BUCKET = saved.b;
    if (saved.p === undefined) delete process.env.FIREBASE_PROJECT_ID; else process.env.FIREBASE_PROJECT_ID = saved.p;
  }
});
