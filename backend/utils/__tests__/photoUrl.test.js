// Security audit 2026-12-18: a photo address from a client is kept only when
// it is a plain https address.
const { isSafePhotoUrl, safePhotoUrls, safePhotoList } = require('../photoUrl');

const GOOD = [
  'https://firebasestorage.googleapis.com/v0/b/b.example/o/circles%2Fa.jpg?alt=media&token=t-1',
  'https://storage.googleapis.com/b.example/places/a.jpg',
  'https://lh3.googleusercontent.com/places/ABC_def-123=s1600-w800',
  'https://is1-ssl.mzstatic.com/image/thumb/x/600x600bb.jpg'
];
const BAD = [
  'http://example.com/a.jpg',
  'javascript:alert(1)',
  'data:image/svg+xml;base64,AAAA',
  'https://example.com/a.jpg"onerror="alert(1)',
  "https://example.com/a.jpg'onload='x",
  'https://example.com/<script>.jpg',
  'https://example.com/a b.jpg',
  ' https://example.com/a.jpg',
  'https://example.com/a.jpg\n',
  'https://example.com/a\u0000.jpg',
  'https://example.com\\@evil.example/a.jpg',
  'https://user:pw@example.com/a.jpg',
  '//example.com/a.jpg',
  'not a url',
  `https://example.com/${'a'.repeat(2100)}`,
  '', null, undefined, 42, {}, ['https://example.com/a.jpg']
];

test('plain https addresses pass, on any host', () => {
  for (const url of GOOD) expect(isSafePhotoUrl(url)).toBe(true);
});

test('anything else is refused', () => {
  for (const url of BAD) expect(isSafePhotoUrl(url)).toBe(false);
});

test('a list keeps the good ones as they were sent, in order', () => {
  expect(safePhotoUrls([GOOD[0], ...BAD, GOOD[2]])).toEqual([GOOD[0], GOOD[2]]);
  expect(safePhotoUrls('https://example.com/a.jpg')).toEqual([]);
  expect(safePhotoUrls(null)).toEqual([]);
});

test('a whole photos array: what the save already holds stays, new entries are checked', () => {
  const legacy = { url: 'http://old.example/a.jpg', caption: 'kept' };
  expect(safePhotoList(['http://old.example/b.jpg', legacy, GOOD[0], 'javascript:alert(1)', { url: GOOD[1] }, { url: 'javascript:x' }, null, 7],
    ['http://old.example/b.jpg', legacy])).toEqual(['http://old.example/b.jpg', legacy, GOOD[0], { url: GOOD[1] }]);
  expect(safePhotoList('nope')).toEqual([]);
});
