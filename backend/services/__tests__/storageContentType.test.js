// Security audit 2026-12-18: an upload's stored type and extension come from
// its bytes, never from the filename the client sent.
const mockSaved = [];
jest.mock('../../config/firebase', () => ({
  getStorage: () => ({
    bucket: (name) => ({
      name,
      file: (path) => ({
        createWriteStream: (options) => {
          const handlers = {};
          return {
            on(event, fn) { handlers[event] = fn; return this; },
            end(buffer) { mockSaved.push({ path, contentType: options.metadata.contentType, size: buffer.length }); setImmediate(() => handlers.finish()); }
          };
        },
        getMetadata: async () => [{ metadata: { firebaseStorageDownloadTokens: 'tok' } }]
      })
    })
  })
}));
const { storedTypeFor, uploadImage } = require('../storage');

const pad = (bytes) => Buffer.concat([Buffer.from(bytes), Buffer.alloc(32)]);
const JPEG = pad([0xff, 0xd8, 0xff, 0xe0]);
const PNG = pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const GIF = pad(Buffer.from('GIF89a'));
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(16)]);
const HEIC = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypheic'), Buffer.alloc(16)]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');
const HTML = Buffer.from('<!doctype html><html><script>alert(1)</script></html>');

beforeAll(() => { process.env.FIREBASE_STORAGE_BUCKET = 'b.example'; });
beforeEach(() => { mockSaved.length = 0; });

test('a real picture gets its real type and extension, whatever it was called', () => {
  expect(storedTypeFor(JPEG, 'place.jpg')).toEqual({ contentType: 'image/jpeg', ext: 'jpg' });
  expect(storedTypeFor(JPEG, 'x.svg+xml')).toEqual({ contentType: 'image/jpeg', ext: 'jpg' });
  expect(storedTypeFor(PNG, 'map-digest-u1.png')).toEqual({ contentType: 'image/png', ext: 'png' });
  expect(storedTypeFor(PNG, 'photo.html')).toEqual({ contentType: 'image/png', ext: 'png' });
  expect(storedTypeFor(GIF, 'a.gif')).toEqual({ contentType: 'image/gif', ext: 'gif' });
  expect(storedTypeFor(WEBP, 'a.webp')).toEqual({ contentType: 'image/webp', ext: 'webp' });
  expect(storedTypeFor(HEIC, 'IMG_1.HEIC')).toEqual({ contentType: 'image/heic', ext: 'heic' });
});

test('a page or an SVG is never stored as one, under any name', () => {
  for (const name of ['x.svg+xml', 'x.svg', 'x.html', 'x.htm', 'x.xml', 'x.js', 'noext', '', undefined]) {
    for (const bytes of [SVG, HTML]) {
      const stored = storedTypeFor(bytes, name);
      expect(stored.contentType).toBe('application/octet-stream');
      expect(stored.ext).toBe('bin');
    }
  }
  // Named as a picture but not one we recognise: still only a download
  expect(storedTypeFor(HTML, 'photo.jpg')).toEqual({ contentType: 'application/octet-stream', ext: 'jpg' });
});

test('uploadImage stores what the bytes are', async () => {
  const url = await uploadImage(JPEG.toString('base64'), 'place-1.jpg');
  expect(url).toMatch(/^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/b\.example\/o\/circles%2F[0-9a-f-]+\.jpg\?alt=media&token=tok$/);
  await uploadImage(`data:image/png;base64,${PNG.toString('base64')}`, 'card.png');
  await uploadImage(SVG.toString('base64'), 'x.svg+xml');
  await uploadImage(HTML.toString('base64'), 'x.html');
  expect(mockSaved.map((f) => [f.contentType, f.path.split('.').pop()])).toEqual([
    ['image/jpeg', 'jpg'], ['image/png', 'png'], ['application/octet-stream', 'bin'], ['application/octet-stream', 'bin']
  ]);
});
