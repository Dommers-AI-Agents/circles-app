// One rule for "a file in our own bucket" (security review 2026-12-18)
const { isStorageImageUrl, parseStorageImageUrl, uploadBucketName } = require('../storageImageUrl');

const opts = { buckets: ['ours.appspot.com'] };
const ok = (url, o = opts) => isStorageImageUrl(url, o);

describe('isStorageImageUrl', () => {
  test('the links our uploads produce pass, folders encoded as %2F included', () => {
    expect(ok('https://firebasestorage.googleapis.com/v0/b/ours.appspot.com/o/postcards%2Fu1%2Fcard.jpg?alt=media&token=abc-123')).toBe(true);
    expect(ok('https://storage.googleapis.com/ours.appspot.com/postcards/u1/card.jpg')).toBe(true);
    expect(ok('https://storage.googleapis.com/ours.appspot.com/a%20b/card%2B1.jpg')).toBe(true);
    expect(ok('  https://storage.googleapis.com/ours.appspot.com/x.png  ')).toBe(true);
    expect(ok('HTTPS://Storage.GoogleApis.com/ours.appspot.com/x.png')).toBe(true);
  });

  test('a ".." that climbs out of the bucket is refused however it is written', () => {
    for (const url of [
      'https://storage.googleapis.com/ours.appspot.com/../evil-bucket/x.html',
      'https://storage.googleapis.com/ours.appspot.com/%2e%2e/evil-bucket/x.html',
      'https://storage.googleapis.com/ours.appspot.com/.%2E/evil-bucket/x.html',
      'https://storage.googleapis.com/ours.appspot.com/a/..%2f..%2fevil-bucket/x.html',
      'https://storage.googleapis.com/ours.appspot.com/a/%2e%2e%2f%2e%2e%2fevil-bucket/x.html',
      'https://storage.googleapis.com/ours.appspot.com/a%5c..%5c..%5cevil/x.html',
      'https://firebasestorage.googleapis.com/v0/b/ours.appspot.com/o/../../../b/evil/o/x.html',
      'https://firebasestorage.googleapis.com/v0/b/ours.appspot.com/o/..%2F..%2Fevil',
      'https://storage.googleapis.com/ours.appspot.com/\\..\\evil/x.html',
      'https://storage.googleapis.com/ours.appspot.com/a/%00/x'
    ]) expect(ok(url)).toBe(false);
  });

  test('another host, bucket, scheme, port or login is refused', () => {
    for (const url of [
      'http://storage.googleapis.com/ours.appspot.com/x.jpg',
      'https://storage.googleapis.com/theirs.appspot.com/x.jpg',
      'https://storage.googleapis.com/ours.appspot.com.evil/x.jpg',
      'https://storage.googleapis.com/ours.appspot.com',
      'https://storage.googleapis.com/ours.appspot.com/',
      'https://storage.googleapis.com.evil.example/ours.appspot.com/x.jpg',
      'https://evil.example/https://storage.googleapis.com/ours.appspot.com/x.jpg',
      'https://storage.googleapis.com@evil.example/ours.appspot.com/x.jpg',
      'https://user:pw@storage.googleapis.com/ours.appspot.com/x.jpg',
      'https://storage.googleapis.com:8443/ours.appspot.com/x.jpg',
      'https://firebasestorage.googleapis.com/v0/b/theirs.appspot.com/o/x.jpg',
      'https://firebasestorage.googleapis.com/v0/b/ours.appspot.com/o/',
      'javascript:alert(1)//https://storage.googleapis.com/ours.appspot.com/x.jpg',
      'https://storage.googleapis.com/ours.appspot.com/x y.jpg',
      'not a url', '', null, undefined, 42, {}
    ]) expect(ok(url)).toBe(false);
  });

  test('hosts can be narrowed; no bucket configured allows nothing', () => {
    const firebaseOnly = { buckets: ['ours.appspot.com'], hosts: ['firebasestorage.googleapis.com'] };
    expect(ok('https://storage.googleapis.com/ours.appspot.com/x.jpg', firebaseOnly)).toBe(false);
    expect(ok('https://firebasestorage.googleapis.com/v0/b/ours.appspot.com/o/x.jpg', firebaseOnly)).toBe(true);
    expect(ok('https://storage.googleapis.com/ours.appspot.com/x.jpg', { buckets: [null] })).toBe(false);
    expect(ok('https://storage.googleapis.com//x.jpg', { buckets: [''] })).toBe(false);
  });

  test('the parsed address is what gets fetched', () => {
    const u = parseStorageImageUrl('https://storage.googleapis.com/ours.appspot.com/a/./b.jpg', opts);
    expect(u.href).toBe('https://storage.googleapis.com/ours.appspot.com/a/b.jpg');
  });

  test('the upload bucket follows the configured order', () => {
    expect(uploadBucketName({ FIREBASE_STORAGE_BUCKET: 'a', GCS_BUCKET_NAME: 'b', FIREBASE_PROJECT_ID: 'p' })).toBe('a');
    expect(uploadBucketName({ GCS_BUCKET_NAME: 'b', FIREBASE_PROJECT_ID: 'p' })).toBe('b');
    expect(uploadBucketName({ FIREBASE_PROJECT_ID: 'p' })).toBe('p.appspot.com');
    expect(uploadBucketName({})).toBeNull();
  });
});
