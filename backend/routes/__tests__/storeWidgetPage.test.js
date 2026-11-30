// /app/widget/store-<slug>: a store's install page (cover, name, tagline,
// four steps, the deferred-link button); an unknown or switched-off store
// gets the generic widget page (2026-11-30).
jest.mock('../../config/firebase', () => ({ getFirestore: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ exists: false }) }) }) }), getMessaging: () => ({}), FieldValue: {}, admin: { firestore: { FieldValue: {} } } }));
const mockFind = jest.fn();
const mockDescriptor = jest.fn();
jest.mock('../../services/storeWidgetService', () => ({
  slugFromWidgetId: (id) => (String(id).startsWith('store-') ? String(id).slice(6) : null),
  findVenueBySlug: (...a) => mockFind(...a),
  isLive: (venue) => !!(venue && venue.storeWidget && venue.storeWidget.enabled !== false),
  descriptorFor: (...a) => mockDescriptor(...a)
}));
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
beforeEach(() => { mockFind.mockReset(); mockDescriptor.mockReset(); });
const get = async (path) => { const res = await fetch(`${base}${path}`); return { status: res.status, text: await res.text() }; };

test('a live store: its page, steps and the clipboard handoff', async () => {
  mockFind.mockResolvedValueOnce({ venueId: 'v1', storeWidget: { enabled: true, slug: 'knightatv' } });
  mockDescriptor.mockResolvedValueOnce({ widgetId: 'store-knightatv', venueId: 'v1', title: 'Knight <ATV>', subtitle: 'Ride "more"', symbolName: 'storefront.fill', accentHex: '#FFEE00', coverUrl: 'https://img.example/cover.jpg' });
  const res = await get('/app/widget/store-knightatv');
  expect(res.status).toBe(200);
  expect(mockFind).toHaveBeenCalledWith('knightatv');
  expect(res.text).toContain('<title>Knight &lt;ATV&gt; on FavCircles</title>');
  expect(res.text).toContain('Ride &quot;more&quot;');
  expect(res.text).not.toContain('<ATV>');
  expect(res.text).toContain('<meta property="og:image" content="https://img.example/cover.jpg">');
  expect(res.text).toContain('<meta name="fc-app-link" content="circles://widget/store-knightatv">');
  expect(res.text).not.toContain('fc-store-url'); // no bounce before the steps are read
  expect(res.text).toMatch(/<a id="get-app" href="https:\/\/apps\.apple\.com\/[^"]*" data-clipboard="favcircles-widget:store-knightatv"/);
  expect(res.text.match(/<li /g)).toHaveLength(4);
  expect(res.text).toContain('<strong>Knight &lt;ATV&gt;</strong> is added to your Widgets tab');
  expect(res.text).toContain('background:#FFEE00;color:#111111'); // dark ink on a light accent
  expect(res.text).toContain('<script src="/public/landing.js"></script>');
});

test('a non-https cover and a bad accent never reach the page', async () => {
  mockFind.mockResolvedValueOnce({ venueId: 'v1', storeWidget: { enabled: true, slug: 'knightatv' } });
  mockDescriptor.mockResolvedValueOnce({ widgetId: 'store-knightatv', title: 'K', subtitle: 'S', accentHex: 'red;x:y', coverUrl: 'javascript:alert(1)' });
  const res = await get('/app/widget/store-knightatv');
  expect(res.text).not.toContain('javascript:');
  expect(res.text).not.toContain('og:image');
  expect(res.text).toContain('background:#1F6FEB;color:#FFFFFF');
});

test('unknown, switched off or failing: the generic page, 200', async () => {
  mockFind.mockResolvedValueOnce(null);
  let res = await get('/app/widget/store-nobody');
  expect(res.status).toBe(200);
  expect(res.text).not.toContain('favcircles-widget:');
  expect(res.text).toContain('circles://widget/store-nobody');

  mockFind.mockResolvedValueOnce({ venueId: 'v1', storeWidget: { enabled: false, slug: 'knightatv' } });
  res = await get('/app/widget/store-knightatv');
  expect(res.status).toBe(200);
  expect(mockDescriptor).not.toHaveBeenCalled();

  mockFind.mockRejectedValueOnce(new Error('firestore down'));
  const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
  res = await get('/app/widget/store-knightatv');
  spy.mockRestore();
  expect(res.status).toBe(200);
  expect(res.text).toContain('Get FavCircles');
});

test('other widget ids never look up a store', async () => {
  const res = await get('/app/widget/water');
  expect(res.status).toBe(200);
  expect(mockFind).not.toHaveBeenCalled();
});
