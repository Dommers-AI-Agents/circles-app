// Shared reels (Wes, 2026-12-15): the clip a share link names, the sharer's
// name, and the page anyone without the app watches it on.
const mockDocs = {};
jest.mock('../../../config/firebase', () => ({
  getFirestore: () => ({
    collection: (name) => ({
      doc: (id) => ({ get: async () => ({ exists: !!(mockDocs[name] || {})[id], data: () => (mockDocs[name] || {})[id] }) })
    })
  }),
  getMessaging: () => ({}),
  FieldValue: {},
  admin: { firestore: { FieldValue: {} } }
}));

const { getSharedClip } = require('../reelFeedService');

beforeEach(() => {
  mockDocs.reelClips = {
    abcdefghijk: { status: 'active', title: 'Best pizza in Charlotte', channelTitle: 'Matt', durationSec: 40,
      interests: ['food', 'local'], globalPlaceId: 'gp1', placeName: 'Bird Pizzeria' },
    hiddenclip1: { status: 'hidden', title: 'Gone' }
  };
  mockDocs.users = {
    wes: { displayName: 'Wes Sgroi' },
    tester: { displayName: 'Test Person', isTestAccount: true }
  };
});

describe('getSharedClip', () => {
  test('an active clip comes back as a feed item with its place', async () => {
    const { item, sharedBy } = await getSharedClip('abcdefghijk', { fromUserId: 'wes' });
    expect(item).toMatchObject({ key: 'yt:abcdefghijk', kind: 'youtube', videoId: 'abcdefghijk',
      title: 'Best pizza in Charlotte', channel: 'Matt', place: { globalPlaceId: 'gp1', name: 'Bird Pizzeria' } });
    expect(sharedBy).toEqual({ id: 'wes', name: 'Wes Sgroi' });
  });

  test('a hidden or unknown clip is 404, a malformed id 400', async () => {
    await expect(getSharedClip('hiddenclip1')).rejects.toMatchObject({ status: 404 });
    await expect(getSharedClip('nosuchclip1')).rejects.toMatchObject({ status: 404 });
    await expect(getSharedClip('../etc')).rejects.toMatchObject({ status: 400 });
  });

  test('test accounts and unknown sharers are never named', async () => {
    expect((await getSharedClip('abcdefghijk', { fromUserId: 'tester' })).sharedBy).toBeNull();
    expect((await getSharedClip('abcdefghijk', { fromUserId: 'nobody' })).sharedBy).toBeNull();
    expect((await getSharedClip('abcdefghijk')).sharedBy).toBeNull();
  });
});

describe('the share page', () => {
  const express = require('express');
  let server;
  let base;
  beforeAll(async () => {
    const app = express();
    // Stands in for middleware/storeSiteHost marking reels.favcircles.com
    app.use((req, res, next) => { if (req.headers['x-test-reels-host']) req.reelsHost = true; next(); });
    app.use(require('../../../routes/sharePageRoutes'));
    await new Promise((resolve) => { server = app.listen(0, resolve); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));
  const get = async (path) => { const res = await fetch(`${base}${path}`); return { status: res.status, text: await res.text() }; };

  test('on reels.favcircles.com the card carries that address and the button leaves for api', async () => {
    const res = await fetch(`${base}/app/reel/abcdefghijk?from=wes`, { headers: { 'x-test-reels-host': '1' } });
    const text = await res.text();
    expect(text).toContain('og:url" content="https://reels.favcircles.com/app/reel/abcdefghijk?from=wes"');
    expect(text).toContain('href="https://api.favcircles.com/app/reel/abcdefghijk?from=wes&amp;get=1"');
    expect(text).toContain('origin=https%3A%2F%2Freels.favcircles.com');
  });

  test('the button without the app: on to the App Store', async () => {
    const res = await fetch(`${base}/app/reel/abcdefghijk?get=1`, { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toMatch(/^https:\/\/apps\.apple\.com\//);
  });

  test('plays the clip in YouTube\'s player, names the sharer and links back to the app', async () => {
    const res = await get('/app/reel/abcdefghijk?from=wes');
    expect(res.status).toBe(200);
    expect(res.text).toContain('https://www.youtube.com/embed/abcdefghijk');
    expect(res.text).toContain('Wes Sgroi shared a reel with you');
    // The button is a Universal Link on another of our hosts (a phone without
    // the app can't open circles://, Wes 2026-12-17); every build knows this host
    expect(res.text).toContain('href="https://circles-backend-196924649787.us-central1.run.app/app/reel/abcdefghijk?from=wes&amp;get=1"');
    expect(res.text).not.toContain('circles://');
    expect(res.text).toContain('og:url" content="https://api.favcircles.com/app/reel/abcdefghijk?from=wes"');
    expect(res.text).toContain('og:image" content="https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg');
    expect(res.text).toContain('/place/gp1');
    expect(res.text).not.toContain('<script>');
    // YouTube refuses an embed with no referrer (error 153); the site's own policy sends none
    expect(res.text).toContain('referrerpolicy="strict-origin-when-cross-origin"');
  });

  test('a gone clip gets a friendly 404', async () => {
    const res = await get('/app/reel/hiddenclip1');
    expect(res.status).toBe(404);
    expect(res.text).toContain("isn't available anymore");
  });
});
