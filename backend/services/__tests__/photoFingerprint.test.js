// Only our own storage is ever downloaded; a failed download is "unknown", never an error.
const { fingerprint, isOurStorage, _cache } = require('../photoFingerprint');

test('fetches only Firebase / Cloud Storage', async () => {
  expect(isOurStorage('https://firebasestorage.googleapis.com/v0/b/x/o/a.jpg')).toBe(true);
  expect(isOurStorage('https://storage.googleapis.com/b/a.jpg')).toBe(true);
  expect(isOurStorage('http://169.254.169.254/latest')).toBe(false);
  expect(await fingerprint('https://evil.example/a.jpg', { fetchImpl: () => { throw new Error('must not fetch'); } })).toBeNull();
});

test('same bytes, same fingerprint; failures are null; results are cached', async () => {
  _cache.clear();
  const ok = (text) => async () => ({ ok: true, arrayBuffer: async () => Buffer.from(text) });
  const a = await fingerprint('https://storage.googleapis.com/b/1.jpg', { fetchImpl: ok('pic') });
  const b = await fingerprint('https://storage.googleapis.com/b/2.jpg', { fetchImpl: ok('pic') });
  expect(a).toBe(b);
  expect(await fingerprint('https://storage.googleapis.com/b/3.jpg', { fetchImpl: async () => ({ ok: false }) })).toBeNull();
  expect(await fingerprint('https://storage.googleapis.com/b/1.jpg', { fetchImpl: () => { throw new Error('cached'); } })).toBe(a);
});
