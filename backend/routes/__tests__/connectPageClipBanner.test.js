// The /connect page advertises the App Clip only once CLIP_FRIEND_INVITE=1
// (the clip build that opens /connect must be live first; 2026-12-03)
jest.mock('../../config/firebase', () => ({ getFirestore: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ displayName: 'Wes' }) }) }) }) }), getMessaging: () => ({}), FieldValue: {}, admin: { firestore: { FieldValue: {} } } }));
const express = require('express');

let server;
let base;
beforeAll(async () => {
  const app = express();
  app.use(require('../sharePageRoutes'));
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
afterEach(() => { delete process.env.CLIP_FRIEND_INVITE; });
const get = async (path) => (await fetch(`${base}${path}`)).text();

test('off: the page is unchanged (no App Clip card)', async () => {
  const html = await get('/connect/wes1?t=abc');
  expect(html).toContain('Wes invited you');
  expect(html).not.toContain('app-clip-bundle-id');
});

test('on: Safari and Messages offer the App Clip card', async () => {
  process.env.CLIP_FRIEND_INVITE = '1';
  const html = await get('/connect/wes1?t=abc');
  expect(html).toContain('app-clip-bundle-id=com.favcircles.circles.Clip');
  expect(html).toContain('circles://connect/wes1?t=abc');
});
