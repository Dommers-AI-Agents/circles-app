// The postcard image relay (security review 2026-12-18): only a real picture
// from our own bucket leaves our origin, and never as a page.
process.env.FIREBASE_STORAGE_BUCKET = 'ours.appspot.com';
const mockShares = {};
jest.mock('../../services/postcardShareService', () => ({
  get: async (token) => mockShares[token] || null,
  appLinksEnabled: () => false, appLinkUrl: () => '', qrTarget: () => ''
}));
const router = require('../postcardPublicRoutes');
const { sniffImageType, relayedImageType, bareContentType } = require('../../utils/imageSniff');

const OURS = 'https://firebasestorage.googleapis.com/v0/b/ours.appspot.com/o/postcards%2Fu1%2Fcard.jpg?alt=media&token=t';
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const HTML = Buffer.from('<!doctype html><html><script>alert(document.domain)</script></html>');

const answer = (status, { body = Buffer.alloc(0), headers = {} } = {}) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: (name) => headers[name.toLowerCase()] || null },
  arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
});

const handler = router.stack.find((layer) => layer.route && String(layer.route.path).includes(':mode')).route.stack[0].handle;
async function call(token, mode = 'image') {
  const res = {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(code) { this.statusCode = code; return this; },
    end() { return this; },
    send(body) { this.body = body; return this; }
  };
  await handler({ params: { token, mode } }, res);
  return res;
}

let calls;
const realFetch = global.fetch;
const serve = (map) => {
  calls = [];
  global.fetch = jest.fn(async (url, options) => { calls.push({ url, options }); return map[url] || answer(404); });
};
afterAll(() => { global.fetch = realFetch; });
beforeEach(() => { for (const k of Object.keys(mockShares)) delete mockShares[k]; });

describe('sniffing', () => {
  test('pictures are known by their first bytes', () => {
    expect(sniffImageType(JPEG)).toBe('image/jpeg');
    expect(sniffImageType(PNG)).toBe('image/png');
    expect(sniffImageType(Buffer.from('GIF89a' + 'x'.repeat(20), 'latin1'))).toBe('image/gif');
    expect(sniffImageType(Buffer.from('RIFF\0\0\0\0WEBPVP8 ' + 'x'.repeat(20), 'latin1'))).toBe('image/webp');
    expect(sniffImageType(Buffer.from('\0\0\0\x18ftypheic' + 'x'.repeat(20), 'latin1'))).toBe('image/heic');
    expect(sniffImageType(HTML)).toBeNull();
    expect(sniffImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'))).toBeNull();
    expect(sniffImageType(null)).toBeNull();
  });
  test('the declared type never makes a non-picture a picture', () => {
    expect(relayedImageType(HTML, 'image/jpeg')).toBeNull();
    expect(relayedImageType(HTML, 'text/html')).toBeNull();
    expect(relayedImageType(JPEG, 'application/octet-stream')).toBe('image/jpeg');
    expect(relayedImageType(JPEG, null)).toBe('image/jpeg');
    expect(bareContentType('Image/JPEG; charset=utf-8')).toBe('image/jpeg');
  });
});

describe('GET /postcard/:token/image', () => {
  test('a picture in our bucket is relayed as what its bytes are, locked down', async () => {
    mockShares.tok = { imageUrl: OURS, placeName: 'Sal’s Bakery' };
    serve({ [OURS]: answer(200, { body: JPEG, headers: { 'content-type': 'application/octet-stream' } }) });
    const res = await call('tok');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBe("sandbox; default-src 'none'");
    expect(res.body.equals(JPEG)).toBe(true);
    expect(calls[0].options).toEqual({ redirect: 'manual' });
    const saved = await call('tok', 'download');
    expect(saved.headers['content-disposition']).toBe('attachment; filename="postcard-sal-s-bakery.jpg"');
  });

  test('a file that is not a picture is refused (415), whatever type the storage server gave', async () => {
    mockShares.tok = { imageUrl: OURS };
    for (const type of ['text/html', 'image/jpeg', 'image/svg+xml']) {
      serve({ [OURS]: answer(200, { body: HTML, headers: { 'content-type': type } }) });
      const res = await call('tok');
      expect(res.statusCode).toBe(415);
      expect(res.body).toBeUndefined();
      expect(res.headers['content-type']).toBeUndefined();
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    }
  });

  test('a stored address that walks out of our bucket is never fetched', async () => {
    for (const imageUrl of [
      'https://storage.googleapis.com/ours.appspot.com/../evil-bucket/x.html',
      'https://storage.googleapis.com/ours.appspot.com/a/..%2f..%2fevil-bucket/x.html',
      'https://evil.example/x.jpg',
      'http://169.254.169.254/computeMetadata/v1/'
    ]) {
      mockShares.tok = { imageUrl };
      serve({});
      const res = await call('tok');
      expect(res.statusCode).toBe(404);
      expect(calls).toHaveLength(0);
    }
  });

  test('a redirect is followed inside our bucket only', async () => {
    const moved = 'https://storage.googleapis.com/ours.appspot.com/postcards/u1/card.png';
    mockShares.tok = { imageUrl: OURS };
    serve({ [OURS]: answer(302, { headers: { location: moved } }), [moved]: answer(200, { body: PNG, headers: { 'content-type': 'image/png' } }) });
    expect((await call('tok')).headers['content-type']).toBe('image/png');

    serve({ [OURS]: answer(302, { headers: { location: 'https://evil.example/x.jpg' } }), 'https://evil.example/x.jpg': answer(200, { body: JPEG }) });
    const res = await call('tok');
    expect(res.statusCode).toBe(404);
    expect(calls.map((c) => c.url)).toEqual([OURS]);

    // A loop ends
    serve({ [OURS]: answer(302, { headers: { location: OURS } }) });
    expect((await call('tok')).statusCode).toBe(502);
    expect(calls.length).toBeLessThanOrEqual(4);
  });

  test('an unknown card, or one whose file is gone', async () => {
    serve({});
    expect((await call('nope')).statusCode).toBe(404);
    mockShares.tok = { imageUrl: OURS };
    expect((await call('tok')).statusCode).toBe(502);
  });
});
