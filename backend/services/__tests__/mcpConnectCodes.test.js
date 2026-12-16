// A code from the app that connects Claude / ChatGPT (2026-12-15): readable,
// one use, 15 minutes.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb, FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue }));
const { McpConnectCodes, normalize } = require('../mcpConnectCodes');

const NOW = Date.parse('2026-12-15T15:00:00Z');
let now = NOW;
const svc = new McpConnectCodes({ db: mockDb, now: () => now });
const maria = { uid: 'maria', email: 'maria@x.com' };

beforeEach(() => { now = NOW; mockDb.rows('mcpConnectCodes').clear(); mockDb.rows('stickerVenues').clear(); });

test('six easy characters; typed loosely still works', () => {
  expect(normalize(' k7p2-qx ')).toBe('K7P2QX');
  expect(normalize('K0P2QX')).toBeNull(); // no zero
  expect(normalize('ABC')).toBeNull();
});

test('a code signs in its owner once', async () => {
  const { code, expiresAt } = await svc.mint(maria, { app: 'claude' });
  expect(code).toMatch(/^[2-9A-HJKMNP-Z]{6}$/);
  expect(expiresAt).toBe('2026-12-15T15:15:00.000Z');
  expect(await svc.redeem(code.toLowerCase())).toMatchObject({ userId: 'maria', email: 'maria@x.com' });
  expect(await svc.redeem(code)).toBeNull();
});

test('after 15 minutes it does nothing', async () => {
  const { code } = await svc.mint(maria);
  now = NOW + 15 * 60 * 1000 + 1;
  expect(await svc.redeem(code)).toBeNull();
});

test('only the store\'s own team marks its setup path', async () => {
  await mockDb.collection('stickerVenues').doc('v1').set({ ownerUserId: 'maria' });
  await mockDb.collection('stickerVenues').doc('v2').set({ ownerUserId: 'someone' });
  await svc.mint(maria, { venueId: 'v1', app: 'chatgpt' });
  await svc.mint(maria, { venueId: 'v2', app: 'chatgpt' });
  await new Promise((r) => setTimeout(r, 20));
  expect((await mockDb.collection('stickerVenues').doc('v1').get()).data()).toMatchObject({ ownerSetup: { aiApp: 'chatgpt' } });
  expect(JSON.stringify((await mockDb.collection('stickerVenues').doc('v2').get()).data())).not.toContain('aiApp');
});

test('the web page\'s chat links carry the same first message', () => {
  const { links } = require('../storeAISetup');
  const out = links({ storeName: 'Finders\' Coffee', city: 'Charlotte' });
  expect(decodeURIComponent(out.claude.split('q=')[1])).toMatch(/^I own Finders' Coffee in Charlotte and I just joined FavCircles\./);
  expect(out.chatgpt).toMatch(/^https:\/\/chatgpt\.com\/\?q=/);
  expect(out.claude).not.toMatch(/\s/);
  // No store yet (the coaster): find it and claim it, never "I own your store"
  const coaster = decodeURIComponent(links({ storeName: 'your store', findStore: true }).grok.split('q=')[1]);
  expect(coaster).toMatch(/^I run a local store/);
  expect(coaster).not.toMatch(/I own your store/);
});
