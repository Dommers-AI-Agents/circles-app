// One photo library per place: who sees what, the owner's order and cover,
// owner removal vs. uploader delete, and race-safe likes.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  getFirestore: () => mockDb,
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));

// Image fingerprints: none by default (the URL rules below are unchanged);
// the same-picture tests set mockHashes
let mockHashes = {};
jest.mock('../photoFingerprint', () => ({
  fingerprints: async (urls) => new Map(urls.filter((u) => mockHashes[u]).map((u) => [u, mockHashes[u]]))
}));

const svc = require('../placePhotoService');

const P = (id, extra = {}) => ({ id, url: `https://x/${id}.jpg`, uploadedBy: 'cust', ...extra });
const OWNER = { canManage: true };
const NOBODY = { canManage: false };

const seed = async (photos, extra = {}) => {
  mockDb.rows('globalPlaces').clear();
  mockDb.rows('stickerVenues').clear();
  mockDb.rows('places').clear();
  await mockDb.collection('globalPlaces').doc('gp').set({ name: 'Cafe', photos, ...extra });
};
const stored = () => mockDb.rows('globalPlaces').get('gp');

describe('who sees what', () => {
  const photos = [P('a'), P('b', { private: true }), P('c', { removedAt: '2026-09-30' }), P('d', { uploadedBy: 'other' }), P('a2', { url: 'https://x/a.jpg' })];

  test('removed photos are gone for everyone; private ones show only to their uploader; one per URL', () => {
    expect(svc.visiblePhotos(photos, 'cust').map((p) => p.id)).toEqual(['a', 'b', 'd']);
    expect(svc.visiblePhotos(photos, 'other').map((p) => p.id)).toEqual(['a', 'd']);
    expect(svc.visiblePhotos(photos, null).map((p) => p.id)).toEqual(['a', 'd']);
  });

  test('hiddenUrls names what a save doc must not bring back', () => {
    expect([...svc.hiddenUrls(photos, 'other')].sort()).toEqual(['https://x/b.jpg', 'https://x/c.jpg']);
    expect([...svc.hiddenUrls(photos, 'cust')]).toEqual(['https://x/c.jpg']);
  });

  test('a new save may reuse only the photos anyone can see', () => {
    // A removed photo used to fill the Add Place form and then be refused
    // on save, leaving the place with no picture (2026-11-24, Giddy Goat)
    expect(svc.publicUrls(photos)).toEqual(['https://x/a.jpg', 'https://x/d.jpg']);
    expect(svc.publicUrls([P('c', { removedAt: 'x' })])).toEqual([]);
    expect(svc.publicUrls(undefined)).toEqual([]);
  });

  test('a photo reused from the place is not the saver\'s own upload', () => {
    const library = [P('a'), P('s', { uploadedBy: null, source: 'auto' }), P('c', { uploadedBy: null, removedAt: 'x' }), P('d', { uploadedBy: 'other' })];
    const declared = ['https://x/a.jpg', 'https://x/s.jpg', 'https://x/c.jpg', 'https://x/d.jpg', 'https://x/new.jpg'];
    expect(svc.ownUrlsNotFromLibrary(library, declared, 'cust')).toEqual(['https://x/a.jpg', 'https://x/new.jpg']);
    expect(svc.ownUrlsNotFromLibrary([], declared, 'cust')).toEqual(declared);
  });

  test('the cover is the first photo everyone can see', () => {
    expect(svc.coverUrl([P('b', { private: true }), P('c', { removedAt: 'x' }), P('d')])).toBe('https://x/d.jpg');
    expect(svc.coverUrl([])).toBeNull();
  });
});

describe('order', () => {
  test('listed ids go first in that order; nothing else moves or is lost', () => {
    const photos = [P('a'), P('b', { private: true }), P('c'), P('d')];
    expect(svc.reordered(photos, ['d', 'nope', 'c', 'd']).map((p) => p.id)).toEqual(['d', 'c', 'a', 'b']);
    expect(svc.movedToFront(photos, 'c').map((p) => p.id)).toEqual(['c', 'a', 'b', 'd']);
  });

  test('reorder and setCover are for the owner/admin only and keep coverPhotoUrl in step', async () => {
    await seed([P('a'), P('b'), P('c')]);
    await expect(svc.reorder('gp', ['c', 'a'], NOBODY)).rejects.toMatchObject({ code: 'forbidden' });
    const out = await svc.reorder('gp', ['c', 'a'], OWNER);
    expect(stored().photos.map((p) => p.id)).toEqual(['c', 'a', 'b']);
    expect(out.coverPhotoUrl).toBe('https://x/c.jpg');
    expect(stored().coverPhotoUrl).toBe('https://x/c.jpg');
    await svc.setCover('gp', 'b', OWNER);
    expect(stored().photos[0].id).toBe('b');
    await expect(svc.setCover('gp', 'b', NOBODY)).rejects.toMatchObject({ code: 'forbidden' });
  });

  test('a private photo can never be the cover', async () => {
    await seed([P('a'), P('b', { private: true })]);
    await expect(svc.setCover('gp', 'b', OWNER)).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('removal', () => {
  test('the owner removes a customer photo softly, so it stays gone', async () => {
    await seed([P('a'), P('b')]);
    const out = await svc.remove('gp', 'a', 'owner', OWNER);
    expect(out.mode).toBe('removed');
    expect(stored().photos).toHaveLength(2);
    expect(stored().photos[0]).toMatchObject({ removedBy: 'owner' });
    expect(stored().coverPhotoUrl).toBe('https://x/b.jpg');
    // Re-adding the same URL doesn't bring it back
    const again = await svc.append('gp', P('a-again', { url: 'https://x/a.jpg' }));
    expect(again.added).toBe(false);
    expect(svc.visiblePhotos(stored().photos, 'cust').map((p) => p.id)).toEqual(['b']);
  });

  test('an uploader deletes their own photo for real; not anyone else\'s', async () => {
    await seed([P('a'), P('d', { uploadedBy: 'other' })]);
    await expect(svc.remove('gp', 'd', 'cust', NOBODY)).rejects.toMatchObject({ code: 'forbidden' });
    const out = await svc.remove('gp', 'a', 'cust', NOBODY);
    expect(out.mode).toBe('deleted');
    expect(stored().photos.map((p) => p.id)).toEqual(['d']);
    await expect(svc.remove('gp', 'a', 'cust', NOBODY)).rejects.toMatchObject({ code: 'not_found' });
  });

  test('an owner deleting their own upload deletes it outright', async () => {
    await seed([P('o', { uploadedBy: 'owner' })]);
    expect((await svc.remove('gp', 'o', 'owner', OWNER)).mode).toBe('deleted');
    expect(stored().photos).toHaveLength(0);
  });
});

describe('append and likes', () => {
  test('new photos go after the owner\'s arrangement', async () => {
    await seed([P('a'), P('b')]);
    const out = await svc.append('gp', P('new'));
    expect(out.added).toBe(true);
    expect(stored().photos.map((p) => p.id)).toEqual(['a', 'b', 'new']);
  });

  test('like / unlike is idempotent and only on photos you can see', async () => {
    await seed([P('a'), P('b', { private: true, uploadedBy: 'someone' })]);
    expect((await svc.setLiked('gp', 'a', 'v', true)).likesCount).toBe(1);
    expect((await svc.setLiked('gp', 'a', 'v', true)).changed).toBe(false);
    expect((await svc.setLiked('gp', 'a', 'v', false)).likesCount).toBe(0);
    await expect(svc.setLiked('gp', 'b', 'v', true)).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('rights and privacy', () => {
  test('venue owner, managers and super-users manage; others don\'t', async () => {
    await seed([], { googlePlaceId: 'g1' });
    await mockDb.collection('stickerVenues').doc('v1').set({ globalPlaceId: 'gp', ownerUserId: 'owner', managerUserIds: ['mgr'] });
    expect((await svc.rightsFor({ uid: 'owner' }, 'gp', stored())).canManage).toBe(true);
    expect((await svc.rightsFor({ uid: 'mgr' }, 'gp', stored())).canManage).toBe(true);
    expect((await svc.rightsFor({ uid: 'cust' }, 'gp', stored())).canManage).toBe(false);
    expect((await svc.rightsFor({ uid: 'wes', isSuperUser: true }, 'gp', stored())).canManage).toBe(true);
  });

  test('a photo is private when every one of the uploader\'s saves is private', async () => {
    await seed([]);
    await mockDb.collection('places').doc('s1').set({ globalPlaceId: 'gp', addedBy: 'cust', privacy: 'private' });
    expect(await svc.uploaderSaveIsPrivate('gp', 'cust')).toBe(true);
    await mockDb.collection('places').doc('s2').set({ globalPlaceId: 'gp', addedBy: 'cust', privacy: 'public' });
    expect(await svc.uploaderSaveIsPrivate('gp', 'cust')).toBe(false);
    expect(await svc.uploaderSaveIsPrivate('gp', 'nobody')).toBe(false);
  });
});

describe('photos that arrive on a save join the one library', () => {
  const user = { uid: 'cust', displayName: 'Cust' };

  test('own uploads are attributed and appended; stock photos only fill an empty library', async () => {
    await seed([P('owner1', { uploadedBy: 'owner' })]);
    const out = await svc.adoptSavePhotos({ globalPlaceId: 'gp', user, photos: ['https://x/mine.jpg', 'https://x/stock.jpg'], ownUrls: ['https://x/mine.jpg'] });
    expect(out.added).toBe(1);
    expect(stored().photos.map((p) => p.url)).toEqual(['https://x/owner1.jpg', 'https://x/mine.jpg']);
    expect(stored().photos[1]).toMatchObject({ uploadedBy: 'cust', uploadedByName: 'Cust', source: 'user_upload' });

    await seed([]);
    await svc.adoptSavePhotos({ globalPlaceId: 'gp', user, photos: ['https://x/stock.jpg'] });
    expect(stored().photos[0]).toMatchObject({ url: 'https://x/stock.jpg', uploadedBy: null, source: 'auto' });
  });

  test('a private save\'s own photo is private, and never fills a library for others', async () => {
    await seed([]);
    await svc.adoptSavePhotos({ globalPlaceId: 'gp', user, photos: ['https://x/a.jpg', 'https://x/s.jpg'], ownUrls: ['https://x/a.jpg'], isPrivate: true });
    expect(stored().photos).toHaveLength(1);
    expect(stored().photos[0].private).toBe(true);
    expect(stored().coverPhotoUrl).toBeNull();
  });

  test('an own photo an older merge stored unattributed is credited to its uploader', async () => {
    await seed([P('old', { uploadedBy: null, source: 'legacy_import' })]);
    await svc.adoptSavePhotos({ globalPlaceId: 'gp', user, ownUrls: ['https://x/old.jpg'] });
    expect(stored().photos).toHaveLength(1);
    expect(stored().photos[0]).toMatchObject({ uploadedBy: 'cust', source: 'user_upload' });
  });

  test('Edit Place removals delete your own library photo, and leave other people\'s', async () => {
    await seed([P('mine'), P('theirs', { uploadedBy: 'other' })]);
    const out = await svc.adoptSavePhotos({ globalPlaceId: 'gp', user, removedUrls: ['https://x/mine.jpg', 'https://x/theirs.jpg'] });
    expect(out.removed).toBe(1);
    expect(stored().photos.map((p) => p.id)).toEqual(['theirs']);
  });

  test('a save without its own tier follows its circle', async () => {
    expect(svc.effectivelyPrivate('private', 'public')).toBe(true);
    expect(svc.effectivelyPrivate(null, 'private')).toBe(true);
    expect(svc.effectivelyPrivate('public', 'private')).toBe(false);
    expect(svc.effectivelyPrivate(null, null)).toBe(false);
    await mockDb.collection('circles').doc('c1').set({ privacy: 'private' });
    expect(await svc.saveIsPrivate({ circleId: 'c1' })).toBe(true);
    expect(await svc.saveIsPrivate({ circleId: 'c1', privacy: 'public' })).toBe(false);
  });
});


// A venue whose only photos were removed is not "pictured" (2026-10-17):
// it gets a Google photo like any bare save.
test('hasVisiblePhotos ignores removed and private entries', () => {
  expect(svc.hasVisiblePhotos([])).toBe(false);
  expect(svc.hasVisiblePhotos(undefined)).toBe(false);
  expect(svc.hasVisiblePhotos([{ id: 'a', url: 'https://x/a.jpg', removedAt: '2026-10-17T19:00:00Z' }])).toBe(false);
  expect(svc.hasVisiblePhotos([{ id: 'b', url: 'https://x/b.jpg', private: true, uploadedBy: 'me' }])).toBe(false);
  expect(svc.hasVisiblePhotos([{ id: 'c', url: 'https://x/c.jpg' }])).toBe(true);
  expect(svc.hasVisiblePhotos(['https://x/legacy.jpg'])).toBe(true);
});

// Canopy, 2026-11-07: an August import left raw Google photo links (expired
// references → HTTP 400) in the library, so the card was empty and the save's
// real photos were never brought in because the library didn't look empty.
test('a raw Google photo link is never shown, never counts as a photo, and never stored', async () => {
  const raw = 'https://maps.googleapis.com/maps/api/place/photo?maxwidth=800&photoreference=AWC&key=K';
  expect(svc.hasVisiblePhotos([{ id: 'g', url: raw, uploadedBy: null, source: 'legacy_import' }])).toBe(false);
  expect(svc.coverUrl([{ id: 'g', url: raw }, P('real')])).toBe('https://x/real.jpg');

  await seed([{ id: 'g', url: raw, uploadedBy: null, source: 'legacy_import' }]);
  await svc.adoptSavePhotos({ globalPlaceId: 'gp', user: { uid: 'cust' }, photos: ['https://x/save.jpg', raw] });
  expect(stored().photos.map((p) => p.url)).toEqual([raw, 'https://x/save.jpg']);
  await seed([]);
  expect((await svc.append('gp', { id: 'n', url: raw })).added).toBe(false);
  expect(stored().photos).toEqual([]);
});

describe('the same picture under a new file name (Wes, 2026-12-07, Charlotte Beer Garden)', () => {
  const user = { uid: 'wes', displayName: 'Wes' };
  afterEach(() => { mockHashes = {}; });

  test('a save re-uploading a library photo adds nothing and the save points at the kept copy', async () => {
    await seed([P('a', { uploadedBy: 'brit' })]);
    await mockDb.collection('places').doc('s1').set({ globalPlaceId: 'gp', photos: ['https://x/a-copy.jpg', 'https://x/new.jpg'] });
    mockHashes = { 'https://x/a.jpg': 'H1', 'https://x/a-copy.jpg': 'H1', 'https://x/new.jpg': 'H2' };
    const out = await svc.adoptSavePhotos({ globalPlaceId: 'gp', user, photos: ['https://x/a-copy.jpg', 'https://x/new.jpg'],
      ownUrls: ['https://x/a-copy.jpg', 'https://x/new.jpg'] });
    expect(out).toMatchObject({ added: 1, duplicates: 1 });
    expect(stored().photos.map((p) => p.url)).toEqual(['https://x/a.jpg', 'https://x/new.jpg']);
    expect(stored().photos.map((p) => p.sha1)).toEqual(['H1', 'H2']);
    expect(mockDb.rows('places').get('s1').photos).toEqual(['https://x/a.jpg', 'https://x/new.jpg']);
  });

  test('one save sending the same picture twice keeps one', async () => {
    await seed([]);
    mockHashes = { 'https://x/p1.jpg': 'H', 'https://x/p2.jpg': 'H' };
    const out = await svc.adoptSavePhotos({ globalPlaceId: 'gp', user, ownUrls: ['https://x/p1.jpg', 'https://x/p2.jpg'] });
    expect(out.added).toBe(1);
    expect(stored().photos.map((p) => p.url)).toEqual(['https://x/p1.jpg']);
  });

  test('a removed picture can\'t come back under a new name; the save drops it', async () => {
    await seed([P('gone', { removedAt: 'x' })]);
    await mockDb.collection('places').doc('s1').set({ globalPlaceId: 'gp', photos: [{ url: 'https://x/again.jpg' }] });
    mockHashes = { 'https://x/gone.jpg': 'H', 'https://x/again.jpg': 'H' };
    await svc.adoptSavePhotos({ globalPlaceId: 'gp', user, ownUrls: ['https://x/again.jpg'] });
    expect(stored().photos).toHaveLength(1);
    expect(mockDb.rows('places').get('s1').photos).toEqual([]);
  });

  test('someone else\'s private copy doesn\'t swallow yours', async () => {
    await seed([P('theirs', { uploadedBy: 'brit', private: true })]);
    mockHashes = { 'https://x/theirs.jpg': 'H', 'https://x/mine.jpg': 'H' };
    const out = await svc.adoptSavePhotos({ globalPlaceId: 'gp', user, ownUrls: ['https://x/mine.jpg'] });
    expect(out.added).toBe(1);
  });

  test('append matches by picture too', async () => {
    await seed([P('a')]);
    mockHashes = { 'https://x/a.jpg': 'H', 'https://x/b.jpg': 'H' };
    const res = await svc.append('gp', { id: 'n', url: 'https://x/b.jpg' });
    expect(res).toMatchObject({ added: false, entry: { id: 'a' } });
    expect(stored().photos).toHaveLength(1);
  });

  test('when fingerprints are unavailable, the address check still works', async () => {
    await seed([P('a')]);
    const out = await svc.adoptSavePhotos({ globalPlaceId: 'gp', user, ownUrls: ['https://x/b.jpg'] });
    expect(out.added).toBe(1);
  });
});
