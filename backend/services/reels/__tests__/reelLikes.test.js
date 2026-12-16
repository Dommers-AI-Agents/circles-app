// Hearts stay hearted and can be found again (Wes, 2026-12-15: "what happens
// when I heart a place? Is that a heart in FavCircles or YouTube?").
const mockStore = { reelClips: {}, reelLikes: {} };
jest.mock('../../../config/firebase', () => {
  const ref = (col, id) => ({
    id,
    get: async () => ({ id, exists: !!mockStore[col][id], data: () => mockStore[col][id] }),
    set: async (data, opts) => { mockStore[col][id] = opts && opts.merge ? { ...(mockStore[col][id] || {}), ...data } : data; },
    delete: async () => { delete mockStore[col][id]; }
  });
  const query = (col, filters = [], order = null, after = null, max = 1000) => ({
    where: (f, op, v) => query(col, [...filters, [f, v]], order, after, max),
    orderBy: (f) => query(col, filters, f, after, max),
    startAfter: (v) => query(col, filters, order, v, max),
    limit: (n) => query(col, filters, order, after, n),
    get: async () => {
      let rows = Object.entries(mockStore[col]).filter(([, d]) => filters.every(([f, v]) => d[f] === v));
      if (order) rows.sort((a, b) => (a[1][order] < b[1][order] ? 1 : -1));
      if (after) rows = rows.filter(([, d]) => d[order] < after);
      rows = rows.slice(0, max);
      const docs = rows.map(([id, d]) => ({ id, exists: true, data: () => d, ref: ref(col, id) }));
      return { docs, empty: !docs.length, size: docs.length };
    }
  });
  const db = {
    collection: (col) => ({ doc: (id) => ref(col, id), ...query(col) }),
    getAll: async (...refs) => Promise.all(refs.map((r) => r.get()))
  };
  return { getFirestore: () => db, getMessaging: () => ({}), FieldValue: {}, admin: { firestore: { FieldValue: {} } } };
});

const { likeClip, unlikeClip, likedClips } = require('../reelFeedService');

beforeEach(() => {
  mockStore.reelLikes = {};
  mockStore.reelClips = {
    aaaaaaaaaaa: { status: 'active', title: 'Topsail Steamer', channelTitle: 'Matthew', globalPlaceId: 'gp1', placeName: 'Topsail Steamer Seafood' },
    bbbbbbbbbbb: { status: 'active', title: 'Pizza' },
    ccccccccccc: { status: 'hidden', title: 'Gone' }
  };
});

test('a heart is kept, listed newest first, and taken back', async () => {
  await likeClip('u1', 'aaaaaaaaaaa');
  await new Promise((r) => setTimeout(r, 5));
  await likeClip('u1', 'bbbbbbbbbbb');
  await likeClip('u2', 'aaaaaaaaaaa');
  let list = await likedClips('u1');
  expect(list.items.map((i) => i.videoId)).toEqual(['bbbbbbbbbbb', 'aaaaaaaaaaa']);
  expect(list.items[1]).toMatchObject({ liked: true, place: { globalPlaceId: 'gp1', name: 'Topsail Steamer Seafood' } });
  await unlikeClip('u1', 'bbbbbbbbbbb');
  list = await likedClips('u1');
  expect(list.items.map((i) => i.videoId)).toEqual(['aaaaaaaaaaa']);
});

test('hearting twice is one heart; a clip YouTube removed drops out of the list', async () => {
  await likeClip('u1', 'aaaaaaaaaaa');
  await likeClip('u1', 'aaaaaaaaaaa');
  expect(Object.keys(mockStore.reelLikes)).toEqual(['u1_aaaaaaaaaaa']);
  mockStore.reelLikes.u1_ccccccccccc = { userId: 'u1', videoId: 'ccccccccccc', likedAt: '2026-12-15T00:00:00Z' };
  expect((await likedClips('u1')).items.map((i) => i.videoId)).toEqual(['aaaaaaaaaaa']);
});

test('bad or unknown clips are refused', async () => {
  await expect(likeClip('u1', '../x')).rejects.toMatchObject({ status: 400 });
  await expect(likeClip('u1', 'zzzzzzzzzzz')).rejects.toMatchObject({ status: 404 });
});
