// Photos and videos in chat (Wes, 2026-12-08): 15 photos a month free, no
// videos; Premium more of both, videos up to 15 s.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));

const mockFiles = new Map(); // path -> size
const mockMeta = new Map();
jest.mock('firebase-admin/storage', () => ({
  getStorage: () => ({
    bucket: () => ({
      name: 'test-bucket',
      file: (path) => ({
        getSignedUrl: async () => [`https://upload.example/${path}`],
        getMetadata: async () => {
          if (!mockFiles.has(path)) throw new Error('not found');
          return [{ size: String(mockFiles.get(path)) }];
        },
        setMetadata: async (m) => { mockMeta.set(path, m); },
        delete: async () => { mockFiles.delete(path); }
      })
    })
  })
}));
const mockPlan = { status: 'none' };
jest.mock('../subscriptionLimitService', () => ({ getUserSubscriptionData: async () => ({ subscriptionStatus: mockPlan.status }) }));

const media = require('../chatMediaService');

beforeEach(async () => {
  for (const c of ['chatMedia', 'chatMediaUsage', 'conversations', 'users']) mockDb.rows(c).clear();
  mockFiles.clear();
  mockMeta.clear();
  mockPlan.status = 'none';
  delete process.env.CHAT_MEDIA_ENABLED;
  await mockDb.collection('conversations').doc('c1').set({ type: 'direct', participants: ['ana', 'bo'] });
  await mockDb.collection('users').doc('ana').set({ displayName: 'Ana' });
});

const uploadAll = (urls, bytes = {}) => {
  for (const [slot, url] of Object.entries(urls)) {
    mockFiles.set(url.replace('https://upload.example/', ''), bytes[slot] || 200 * 1024);
  }
};

async function sendPhoto(uid = 'ana') {
  const s = await media.start('c1', uid, { kind: 'photo', width: 1600, height: 1200 });
  uploadAll(s.uploadUrls);
  return media.attach('c1', uid, s.attachmentId);
}

describe('allowance (pure)', () => {
  test('free: 15 photos, no videos; Premium and trial: more of both, 15 s videos', () => {
    const free = media.allowanceFor('none');
    expect(free).toMatchObject({ isPremium: false, photos: { limit: 15 }, videos: { limit: 0 }, videoMaxSeconds: 15 });
    for (const status of ['active', 'trial', 'grace_period']) {
      const p = media.allowanceFor(status);
      expect(p.isPremium).toBe(true);
      expect(p.photos.limit).toBeGreaterThan(15);
      expect(p.videos.limit).toBeGreaterThan(0);
      expect(p.videoMaxSeconds).toBe(15);
    }
  });

  test('a free video is refused with the upgrade line; a long Premium one too', () => {
    expect(media.refusal(media.allowanceFor('none'), {}, 'video', 10)).toMatchObject({ code: 'chat_video_premium', details: { upgradeRequired: true } });
    expect(media.refusal(media.allowanceFor('active'), {}, 'video', 16.2)).toMatchObject({ code: 'chat_video_too_long' });
    expect(media.refusal(media.allowanceFor('active'), {}, 'video', 15.3)).toBeNull();
  });

  test('uploads in flight count until they expire', () => {
    const now = Date.now();
    const usage = { photos: 14, pending: { a: { kind: 'photo', at: now - 1000 } } };
    expect(media.refusal(media.allowanceFor('none'), usage, 'photo', null, now)).toMatchObject({ code: 'chat_media_limit' });
    const stale = { photos: 14, pending: { a: { kind: 'photo', at: now - media.UPLOAD_TTL_MS - 1 } } };
    expect(media.refusal(media.allowanceFor('none'), stale, 'photo', null, now)).toBeNull();
  });
});

describe('send flow', () => {
  test('photo 15 goes, photo 16 is refused; the count is per month', async () => {
    for (let i = 0; i < 15; i++) await sendPhoto();
    await expect(media.start('c1', 'ana', { kind: 'photo' })).rejects.toMatchObject({ code: 'chat_media_limit' });
    const a = await media.allowance('ana');
    expect(a.photos).toEqual({ used: 15, limit: 15, left: 0 });
    const nextMonth = Date.parse(`${media.monthKey()}-01T00:00:00Z`) + 40 * 24 * 3600 * 1000;
    expect((await media.allowance('ana', { now: nextMonth })).photos.left).toBe(15);
  });

  test('the message gets server-minted URLs, a thumb and a year of caching', async () => {
    const out = await sendPhoto();
    expect(out.mediaUrl).toMatch(/chat%2Fc1%2Fana%2F.+\.jpg\?alt=media&token=/);
    expect(out.metadata).toMatchObject({ kind: 'photo', width: 1600, height: 1200 });
    expect(out.metadata.thumbUrl).toMatch(/_thumb\.jpg/);
    expect([...mockMeta.values()][0].cacheControl).toMatch(/max-age=31536000/);
  });

  test('a retry of the same attachment isn’t charged twice; a sent one points at its message', async () => {
    const s = await media.start('c1', 'ana', { kind: 'photo' });
    uploadAll(s.uploadUrls);
    await media.attach('c1', 'ana', s.attachmentId);
    await media.attach('c1', 'ana', s.attachmentId);
    expect((await media.allowance('ana')).photos.used).toBe(1);
    await media.markSent(s.attachmentId, 'm1');
    expect((await media.attach('c1', 'ana', s.attachmentId)).alreadySentMessageId).toBe('m1');
  });

  test('Premium video: poster is the mediaUrl so older apps show a still', async () => {
    mockPlan.status = 'active';
    const s = await media.start('c1', 'ana', { kind: 'video', durationSec: 14.8 });
    expect(Object.keys(s.uploadUrls).sort()).toEqual(['poster', 'thumb', 'video']);
    uploadAll(s.uploadUrls, { video: 3 * 1024 * 1024 });
    const out = await media.attach('c1', 'ana', s.attachmentId);
    expect(out.mediaUrl).toMatch(/\.jpg\?/);
    expect(out.metadata).toMatchObject({ kind: 'video', durationSec: 14.8 });
    expect(out.metadata.videoUrl).toMatch(/\.mp4\?/);
  });

  test('an oversize upload is deleted, refused and its slot given back', async () => {
    const s = await media.start('c1', 'ana', { kind: 'photo' });
    uploadAll(s.uploadUrls, { photo: 50 * 1024 * 1024 });
    await expect(media.attach('c1', 'ana', s.attachmentId)).rejects.toMatchObject({ code: 'chat_media_too_large' });
    expect(mockFiles.size).toBe(0);
    expect((await media.allowance('ana')).photos.left).toBe(15);
  });

  test('only a participant, never blocked, and never someone else’s upload', async () => {
    await expect(media.start('c1', 'stranger', { kind: 'photo' })).rejects.toMatchObject({ code: 'conversation_not_found' });
    await mockDb.collection('users').doc('ana').set({ displayName: 'Ana', blockedUsers: ['bo'] });
    await expect(media.start('c1', 'ana', { kind: 'photo' })).rejects.toMatchObject({ code: 'blocked' });
    await mockDb.collection('users').doc('ana').set({ displayName: 'Ana' });
    const s = await media.start('c1', 'ana', { kind: 'photo' });
    uploadAll(s.uploadUrls);
    await expect(media.attach('c1', 'bo', s.attachmentId)).rejects.toMatchObject({ code: 'attachment_not_found' });
  });

  test('the kill switch stops new uploads', async () => {
    process.env.CHAT_MEDIA_ENABLED = '0';
    await expect(media.start('c1', 'ana', { kind: 'photo' })).rejects.toMatchObject({ code: 'chat_media_off' });
    expect((await media.allowance('ana')).enabled).toBe(false);
  });

  test('deleting the message deletes its files; abandoned uploads are swept', async () => {
    const out = await sendPhoto();
    await media.deleteForMessage({ senderId: 'ana', metadata: out.metadata });
    expect(mockFiles.size).toBe(0);

    const s = await media.start('c1', 'ana', { kind: 'photo' });
    uploadAll(s.uploadUrls);
    const later = Date.now() + media.UPLOAD_TTL_MS + 60000;
    expect(await media.sweepAbandoned({ now: later })).toMatchObject({ chatMediaAbandoned: 1 });
    expect(mockFiles.size).toBe(0);
  });
});

// Security audit 2026-12-18: what a message sent WITHOUT an attachment may carry.
describe('clientMessageMedia', () => {
  const saved = process.env.FIREBASE_STORAGE_BUCKET;
  beforeAll(() => { process.env.FIREBASE_STORAGE_BUCKET = 'b.example'; });
  afterAll(() => { if (saved === undefined) delete process.env.FIREBASE_STORAGE_BUCKET; else process.env.FIREBASE_STORAGE_BUCKET = saved; });
  const ours = 'https://firebasestorage.googleapis.com/v0/b/b.example/o/circles%2Fweb-1.jpg?alt=media&token=t';

  test('a typed message is untouched', () => {
    expect(media.clientMessageMedia({ type: 'text' })).toEqual({ mediaUrl: null, metadata: {} });
  });

  test('the web app\'s picture (our own upload) goes through', () => {
    expect(media.clientMessageMedia({ type: 'image', mediaUrl: ours })).toEqual({ mediaUrl: ours, metadata: {} });
  });

  test('a picture anywhere else is refused, and so is one with no address', () => {
    for (const mediaUrl of ['https://evil.example/pixel.gif', 'https://firebasestorage.googleapis.com/v0/b/other/o/a.jpg', undefined]) {
      expect(media.clientMessageMedia({ type: 'image', mediaUrl }).refused).toMatchObject({ status: 400, code: 'media_url_not_allowed' });
    }
  });

  test('pictures stop with the switch', () => {
    process.env.CHAT_MEDIA_ENABLED = '0';
    expect(media.clientMessageMedia({ type: 'image', mediaUrl: ours }).refused).toMatchObject({ status: 503, code: 'chat_media_off' });
    expect(media.clientMessageMedia({ type: 'text' }).refused).toBeUndefined();
  });

  test('nobody dresses a message up as a chat photo or video', () => {
    const out = media.clientMessageMedia({
      type: 'text',
      mediaUrl: 'https://evil.example/x',
      metadata: { kind: 'video', videoUrl: 'https://evil.example/v.mp4', thumbUrl: 'https://evil.example/t.jpg', durationSec: 900, note: 'hi' }
    });
    expect(out).toEqual({ mediaUrl: null, metadata: { note: 'hi' } });
  });

  test('a shared place or circle card keeps its fields; a picture that is not ours is dropped, never refused', () => {
    const place = media.clientMessageMedia({
      type: 'place_share',
      metadata: { placeId: 'p1', placeName: 'Canopy', address: '1 Main St', lat: 35.2, lng: -80.8, photoUrl: ours }
    });
    expect(place.refused).toBeUndefined();
    expect(place.metadata).toEqual({ placeId: 'p1', placeName: 'Canopy', address: '1 Main St', lat: 35.2, lng: -80.8, photoUrl: ours });
    const circle = media.clientMessageMedia({
      type: 'circle_share',
      metadata: { circleId: 'c1', circleName: 'Coffee', placeCount: 4, coverUrl: 'http://tracker.example/c.png' }
    });
    expect(circle.metadata).toEqual({ circleId: 'c1', circleName: 'Coffee', placeCount: 4 });
  });

  test('metadata that is not an object becomes an empty one', () => {
    expect(media.clientMessageMedia({ type: 'text', metadata: 'kind=video' }).metadata).toEqual({});
  });
});
