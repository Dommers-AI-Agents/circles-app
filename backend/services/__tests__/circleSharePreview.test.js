// A shared circle's link preview names the circle (Messages never runs the
// page's script; it said "Circle on Circles" — found 2026-12-03).
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));
jest.mock('../circleAccess', () => ({ canOpenPublicCircle: jest.fn(async (c) => c.owner !== 'privateProfile') }));

const fs = require('fs');
const path = require('path');
const { publicCirclePreview, withPreviewTags } = require('../circleSharePreview');

const page = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'circle-share.html'), 'utf8');

beforeEach(() => { for (const col of mockDb.collections.values()) col.store.docs.clear(); });

test('a public circle gets its name, place count and cover in the preview tags', async () => {
  mockDb.collection('circles').doc('c1').set({ name: 'My Fishing Holes', privacy: 'public', owner: 'u1', placesCount: 3,
    coverImage: 'https://firebasestorage.googleapis.com/lake.jpg' });
  const preview = await publicCirclePreview(mockDb, 'c1');
  expect(preview).toEqual({ name: 'My Fishing Holes', description: '3 places', image: 'https://firebasestorage.googleapis.com/lake.jpg' });
  const html = withPreviewTags(page, preview, 'c1');
  expect(html).toContain('<title>My Fishing Holes on FavCircles</title>');
  expect(html).toContain('<meta property="og:title" content="My Fishing Holes on FavCircles">');
  expect(html).toContain('<meta name="twitter:title" content="My Fishing Holes on FavCircles">');
  expect(html).toContain('<meta property="og:description" content="3 places">');
  expect(html).toContain('<meta property="og:image" content="https://firebasestorage.googleapis.com/lake.jpg">');
  expect(html).toContain('<meta property="og:url" content="https://api.favcircles.com/circle/c1">');
  expect(html).not.toContain('Circle on Circles"');
});

test('private, deleted, private-profile and missing circles keep the generic tags', async () => {
  mockDb.collection('circles').doc('p').set({ name: 'Secret', privacy: 'private', owner: 'u1' });
  mockDb.collection('circles').doc('d').set({ name: 'Gone', privacy: 'public', owner: 'u1', deletedAt: '2026-12-01' });
  mockDb.collection('circles').doc('pp').set({ name: 'Hidden', privacy: 'public', owner: 'privateProfile' });
  for (const id of ['p', 'd', 'pp', 'nope']) expect(await publicCirclePreview(mockDb, id)).toBeNull();
  expect(withPreviewTags(page, null, 'p')).toBe(page);
});

test('names are escaped', () => {
  const html = withPreviewTags(page, { name: 'Bob "the" <Bass>', description: '1 place', image: null }, 'c2');
  expect(html).toContain('content="Bob &quot;the&quot; &lt;Bass&gt; on FavCircles"');
});
