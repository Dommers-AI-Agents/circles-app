// Shared reels (Wes, 2026-12-19): links from Instagram, TikTok and YouTube
// become one item per reel, seen by the sharer's network.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));

const svc = require('../reels/sharedReelService');

beforeEach(() => { for (const col of mockDb.collections.values()) col.store.docs.clear(); });

test('parseReelUrl reads every reel link shape and nothing else', () => {
  expect(svc.parseReelUrl('Check this https://www.instagram.com/reel/DhIkb70gazc/?igsh=abc')).toMatchObject({ platform: 'instagram', id: 'DhIkb70gazc', key: 'instagram_DhIkb70gazc' });
  expect(svc.parseReelUrl('https://www.instagram.com/lucien.chef/reel/DQx1y2z3abc/')).toMatchObject({ key: 'instagram_DQx1y2z3abc' });
  expect(svc.parseReelUrl('https://instagram.com/p/CxYz12345ab/')).toMatchObject({ platform: 'instagram', id: 'CxYz12345ab' });
  expect(svc.parseReelUrl('https://www.tiktok.com/@scout2015/video/6718335390845095173?is_from_webapp=1')).toMatchObject({ platform: 'tiktok', id: '6718335390845095173', url: 'https://www.tiktok.com/@scout2015/video/6718335390845095173' });
  expect(svc.parseReelUrl('https://vm.tiktok.com/ZMabc123/')).toMatchObject({ platform: 'tiktok', short: true });
  expect(svc.parseReelUrl('https://youtube.com/shorts/dQw4w9WgXcQ?feature=share')).toMatchObject({ platform: 'youtube', key: 'youtube_dQw4w9WgXcQ' });
  expect(svc.parseReelUrl('https://youtu.be/dQw4w9WgXcQ')).toMatchObject({ key: 'youtube_dQw4w9WgXcQ' });
  expect(svc.parseReelUrl('https://maps.app.goo.gl/abc')).toBeNull();
  expect(svc.parseReelUrl('https://www.instagram.com/favcircles/')).toBeNull();
  expect(svc.parseReelUrl('no link here')).toBeNull();
});

test('a TikTok short link follows its redirect to the full link, TikTok hosts only', async () => {
  const fetchImpl = jest.fn(async () => ({ headers: { get: () => 'https://www.tiktok.com/@scout2015/video/6718335390845095173?_r=1' } }));
  const full = await svc.resolveShortLink(svc.parseReelUrl('https://vm.tiktok.com/ZMabc123/'), { fetchImpl });
  expect(full).toMatchObject({ key: 'tiktok_6718335390845095173' });
  const evil = jest.fn(async () => ({ headers: { get: () => 'https://evil.example/x' } }));
  expect(await svc.resolveShortLink(svc.parseReelUrl('https://vm.tiktok.com/ZMabc123/'), { fetchImpl: evil })).toBeNull();
});

test('instagramMetaFromHtml takes the account, caption and cover; null behind a login wall', () => {
  const html = '<meta property="og:title" content="FavCircles on Instagram: &quot;Your friend posts their favorite bar &#x1f378;&quot;">'
    + '<meta property="og:image" content="https://scontent-atl3-1.cdninstagram.com/v/abc.jpg?x=1&amp;y=2">'
    + '<meta property="og:url" content="https://www.instagram.com/favcircles/reel/DhIkb70gazc/">';
  expect(svc.instagramMetaFromHtml(html)).toEqual({
    title: 'Your friend posts their favorite bar 🍸', author: '@favcircles',
    coverUrl: 'https://scontent-atl3-1.cdninstagram.com/v/abc.jpg?x=1&y=2'
  });
  expect(svc.instagramMetaFromHtml('<title>Login • Instagram</title>')).toBeNull();
});

test('only the platforms\' own image hosts are copied', () => {
  expect(svc.isCoverHost('https://scontent-atl3-1.cdninstagram.com/v/a.jpg')).toBe(true);
  expect(svc.isCoverHost('https://p16-sign-va.tiktokcdn.com/obj/a.jpeg')).toBe(true);
  expect(svc.isCoverHost('https://i.ytimg.com/vi/x/hqdefault.jpg')).toBe(true);
  expect(svc.isCoverHost('https://evil.example/cdninstagram.com.jpg')).toBe(false);
  expect(svc.isCoverHost('http://i.ytimg.com/vi/x.jpg')).toBe(false);
});

const okMeta = { title: 'Best toast', author: '@lucien.chef', coverUrl: 'https://scontent.cdninstagram.com/v/t.jpg' };
const deps = (over = {}) => ({ fetchImpl: jest.fn(), copyCover: jest.fn(async () => 'https://firebasestorage.googleapis.com/copy.jpg'), ...over });

test('sharing makes one reel and one share; sharing again only updates note and audience', async () => {
  const d = deps({ fetchImpl: jest.fn(async () => ({ ok: true, text: async () =>
    `<meta property="og:title" content="Lucien on Instagram: &quot;Best toast&quot;"><meta property="og:image" content="${okMeta.coverUrl}"><meta property="og:url" content="https://www.instagram.com/lucien.chef/reel/DQx1y2z3abc/">` })) });
  const first = await svc.shareReel('u1', { url: 'https://www.instagram.com/reel/DQx1y2z3abc/', note: 'This toast 😂' }, d);
  expect(first).toEqual({ key: 'instagram_DQx1y2z3abc', platform: 'instagram', updated: false });
  const reel = (await mockDb.collection('sharedReels').doc('instagram_DQx1y2z3abc').get()).data();
  expect(reel).toMatchObject({ author: '@lucien.chef', title: 'Best toast', coverUrl: 'https://firebasestorage.googleapis.com/copy.jpg', status: 'active' });
  const share = (await mockDb.collection('sharedReelShares').doc('instagram_DQx1y2z3abc_u1').get()).data();
  expect(share).toMatchObject({ visibility: 'followers', note: 'This toast 😂' });

  const again = await svc.shareReel('u1', { url: 'https://www.instagram.com/lucien.chef/reel/DQx1y2z3abc/', visibility: 'myNetwork' }, d);
  expect(again.updated).toBe(true);
  expect(d.copyCover).toHaveBeenCalledTimes(1);
  expect((await mockDb.collection('sharedReelShares').doc('instagram_DQx1y2z3abc_u1').get()).data()).toMatchObject({ visibility: 'myNetwork', sharedAt: share.sharedAt });
});

test('a link that is not a reel is refused; an unknown audience falls back to followers', async () => {
  await expect(svc.shareReel('u1', { url: 'https://example.com/x' }, deps())).rejects.toMatchObject({ status: 400 });
  const d = deps({ fetchImpl: jest.fn(async () => ({ ok: false })) });
  await svc.shareReel('u1', { url: 'https://youtube.com/shorts/dQw4w9WgXcQ', visibility: 'everyone!' , clientMeta: { title: 'From the phone' } }, d);
  expect((await mockDb.collection('sharedReelShares').doc('youtube_dQw4w9WgXcQ_u1').get()).data().visibility).toBe('followers');
  expect((await mockDb.collection('sharedReels').doc('youtube_dQw4w9WgXcQ').get()).data().title).toBe('From the phone');
});

test('the network sees each reel once with every sharer it may see, newest first', async () => {
  const now = Date.now();
  const iso = (minsAgo) => new Date(now - minsAgo * 60000).toISOString();
  mockDb.collection('users').doc('a').set({ displayName: 'Brittany' });
  mockDb.collection('users').doc('b').set({ displayName: 'Sal' });
  mockDb.collection('users').doc('t').set({ displayName: 'Test', isTestAccount: true });
  mockDb.collection('sharedReels').doc('instagram_R1').set({ platform: 'instagram', url: 'u1', status: 'active', title: 'One' });
  mockDb.collection('sharedReels').doc('tiktok_R2').set({ platform: 'tiktok', url: 'u2', status: 'active', title: 'Two' });
  mockDb.collection('sharedReels').doc('youtube_R3').set({ platform: 'youtube', url: 'u3', status: 'under_review' });
  const put = (key, uid, mins, over = {}) => mockDb.collection('sharedReelShares').doc(`${key}_${uid}`).set({ reelKey: key, userId: uid, sharedAt: iso(mins), visibility: 'followers', deletedAt: null, ...over });
  put('instagram_R1', 'a', 30, { note: 'So good' });
  put('instagram_R1', 'b', 10);
  put('tiktok_R2', 'b', 5, { visibility: 'private' });
  put('tiktok_R2', 't', 4);
  put('youtube_R3', 'a', 3);
  const net = { viewerNetwork: async () => ({ graphIds: ['me', 'a', 'b', 't'], viewerCtx: { following: new Set(['a', 'b', 't']), connections: new Set(), innerCircle: new Set() }, excluded: new Set() }) };
  const items = await svc.networkSharedReels('me', { deps: net });
  expect(items.map((i) => i.key)).toEqual(['instagram_R1']);
  expect(items[0].sharers.map((s) => s.name)).toEqual(['Sal', 'Brittany']);
  expect(items[0]).toMatchObject({ note: 'So good', noteBy: 'Brittany', mine: false });

  await svc.hideReel('me', 'instagram_R1');
  expect(await svc.networkSharedReels('me', { deps: net })).toEqual([]);
});

test('every report reaches the admin, once per person; three hide the reel from everyone', async () => {
  mockDb.collection('sharedReels').doc('instagram_R9').set({ status: 'active', reportCount: 0 });
  const alertAdmin = jest.fn();
  await svc.reportReel('x', 'instagram_R9', 'spam', { alertAdmin });
  await svc.reportReel('x', 'instagram_R9', 'spam', { alertAdmin });
  await svc.reportReel('y', 'instagram_R9', null, { alertAdmin });
  expect((await mockDb.collection('sharedReels').doc('instagram_R9').get()).data()).toMatchObject({ reportCount: 2, status: 'active' });
  await svc.reportReel('z', 'instagram_R9', null, { alertAdmin });
  expect((await mockDb.collection('sharedReels').doc('instagram_R9').get()).data().status).toBe('under_review');
  // One alert per new report (never for the same person twice); the third says it's hidden
  expect(alertAdmin).toHaveBeenCalledTimes(3);
  expect(alertAdmin.mock.calls[2][0]).toMatchObject({ key: 'shared-reel-instagram_R9-hidden' });
});

describe('in Reels for You', () => {
  const feed = require('../reels/reelFeedService');
  const net = [
    { key: 'instagram_A', mine: false }, { key: 'tiktok_B', mine: false }, { key: 'youtube_C', mine: true },
    { key: 'instagram_D', mine: false }, { key: 'instagram_E', mine: false }, { key: 'instagram_F', mine: false }
  ];

  test('up to three unseen reels others shared lead the page, never seen, hidden or own ones', () => {
    const items = feed.sharedLeadItems(net, { seen: { 's:instagram_A': 'x' }, hidden: { 's:tiktok_B': true } }, new Set(['s:instagram_D']));
    expect(items.map((i) => i.key)).toEqual(['s:instagram_E', 's:instagram_F']);
    expect(items[0]).toMatchObject({ kind: 'shared', why: 'network', shared: { key: 'instagram_E' } });
    expect(feed.sharedLeadItems(net, null, new Set())).toHaveLength(3);
  });

  test('only phones that ask for shared reels get them', () => {
    expect(feed.wantsShared('shared')).toBe(true);
    expect(feed.wantsShared('moment, shared')).toBe(true);
    expect(feed.wantsShared(undefined)).toBe(false);
    expect(feed.wantsShared('sharedx')).toBe(false);
  });

  test('watching a shared reel is recorded as seen; odd keys are dropped', () => {
    const clean = feed.cleanEvents([{ key: 's:instagram_DQx1y2z3abc', dwellMs: 4000 }, { key: 's:myspace_1' }, { key: 's:../x' }]);
    expect(clean).toHaveLength(1);
    expect(clean[0]).toMatchObject({ key: 's:instagram_DQx1y2z3abc', kind: 'shared' });
  });
});

test('a key that is not a reel never reaches a document path', async () => {
  await expect(svc.hideReel('me', 'instagram_x/../../users/me')).rejects.toMatchObject({ status: 400 });
  await expect(svc.removeShare('me', 'nope')).rejects.toMatchObject({ status: 400 });
  expect(await svc.hideReel('me', 's:tiktok_123')).toEqual({ hidden: true });
});

describe('in the weekly email', () => {
  const { sharedReelsFor } = require('../weeklyEmail/content');
  const { sharedReelsSection } = require('../weeklyEmail/html');
  const reel = (i, over = {}) => ({ key: `instagram_${i}`, platform: 'instagram', title: `Reel ${i}`, author: '@chef', coverUrl: null,
    sharers: [{ name: 'Brittany' }], note: null, noteBy: null, ...over });

  test('this week’s reels from the network, four shown, the rest counted', async () => {
    const networkSharedReels = jest.fn(async () => [1, 2, 3, 4, 5, 6].map((i) => reel(i)));
    const got = await sharedReelsFor('me', { networkSharedReels });
    expect(networkSharedReels).toHaveBeenCalledWith('me', { sinceDays: 7, limit: 60 });
    expect(got.total).toBe(6);
    expect(got.items).toHaveLength(4);
    expect(await sharedReelsFor('me', { networkSharedReels: async () => [] })).toBeNull();
  });

  test('the section names who shared, escapes everything and links to the whole list', () => {
    const html = sharedReelsSection({ total: 5, items: [reel(1, { note: '<b>so</b> good', noteBy: 'Sal', sharers: [{ name: 'Sal' }, { name: 'Brittany' }, { name: 'Jo' }, { name: 'Al' }] }), reel(2, { platform: 'tiktok', title: null })] });
    expect(html).toContain('5 reels your network shared');
    expect(html).toContain('Sal, Brittany and 2 others');
    expect(html).toContain('&lt;b&gt;so&lt;/b&gt; good');
    expect(html).toContain('A reel from TikTok');
    expect(html).toContain('+ 3 more reels in the app.');
    expect(html).toContain('https://api.favcircles.com/app/reels/shared?path=reels/shared');
    expect(sharedReelsSection(null)).toBe('');
  });
});
