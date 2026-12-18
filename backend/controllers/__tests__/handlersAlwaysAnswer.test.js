// Security audit 2026-12-18: async handlers that awaited outside a try left
// the request hanging when something threw (Express 4 does not catch a
// rejected handler). Each one now answers.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  admin: { firestore: { FieldPath: { documentId: () => '__name__' }, FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue } },
  getFirestore: () => mockDb,
  getAuth: () => ({}),
  getMessaging: () => ({}),
  getStorage: () => ({ bucket: () => ({}) }),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));
const mockLinks = { resolve: jest.fn(), logClick: jest.fn(), withRef: (url) => `${url}&ref=1`, searchUrl: ({ name }) => `https://www.opentable.com/s?term=${encodeURIComponent(name)}` };
jest.mock('../../services/opentable/linkService', () => mockLinks);
const mockEvents = { getLocalFeed: jest.fn(), searchLocalEvents: jest.fn() };
jest.mock('../../services/nearbyEventsService', () => mockEvents);
const mockAttest = { checkRequest: jest.fn(), declaresAttest: jest.fn(() => true), enforcing: jest.fn(() => false) };
jest.mock('../../services/appAttest/appAttestService', () => mockAttest);
jest.mock('../../services/venueSlugService', () => ({ ...jest.requireActual('../../services/venueSlugService'), ensureSlug: jest.fn(async () => 'slug') }));

const run = async (handler, req = {}) => {
  const res = {
    statusCode: 200, body: undefined, redirectedTo: null, headersSent: false,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; this.headersSent = true; return this; },
    send(b) { this.body = b; this.headersSent = true; return this; },
    set() { return this; },
    redirect(code, url) { this.statusCode = code; this.redirectedTo = url; this.headersSent = true; return this; }
  };
  const next = jest.fn();
  // The promise must settle: a rejection here is the old hang
  await handler({ params: {}, query: {}, body: {}, headers: {}, method: 'GET', originalUrl: '/x', ...req }, res, next);
  return { res, next };
};

beforeEach(() => jest.clearAllMocks());

describe('GET /go/opentable', () => {
  const { redirect } = require('../opentableLinkController');

  test('the usual answer is unchanged', async () => {
    mockLinks.resolve.mockResolvedValue({ url: 'https://www.opentable.com/r/1', matched: true, rid: 1 });
    const { res } = await run(redirect, { query: { name: 'Canopy' } });
    expect([res.statusCode, res.redirectedTo]).toEqual([302, 'https://www.opentable.com/r/1']);
  });

  test('a failed lookup sends OpenTable’s own search instead of hanging', async () => {
    mockLinks.resolve.mockRejectedValue(new Error('firestore down'));
    const { res } = await run(redirect, { query: { name: 'Canopy' } });
    expect(res.statusCode).toBe(302);
    expect(res.redirectedTo).toBe('https://www.opentable.com/s?term=Canopy&ref=1');
  });
});

describe('nearby events', () => {
  const { getNearbyEvents, searchNearbyEvents } = require('../venues/rewardScanController');

  test('a source being down still answers with empty lists', async () => {
    mockEvents.getLocalFeed.mockRejectedValue(new Error('down'));
    mockEvents.searchLocalEvents.mockRejectedValue(new Error('down'));
    const feed = await run(getNearbyEvents, { user: { uid: 'wes' }, query: { lat: '35', lng: '-80' } });
    expect(feed.res.body).toEqual({ success: true, data: { events: [], markets: [], attribution: null, source: 'ticketmaster' } });
    const search = await run(searchNearbyEvents, { user: { uid: 'wes' }, query: { q: 'jazz' } });
    expect(search.res.body).toEqual({ success: true, data: { query: 'jazz', events: [], nearby: true, attribution: null } });
  });

  test('anything thrown outside the service call answers 500', async () => {
    mockEvents.getLocalFeed.mockImplementation(() => { throw new Error('sync'); });
    mockEvents.searchLocalEvents.mockImplementation(() => { throw new Error('sync'); });
    for (const handler of [getNearbyEvents, searchNearbyEvents]) {
      const { res } = await run(handler, { user: { uid: 'wes' } });
      expect(res.statusCode).toBe(500);
      expect(res.body.success).toBe(false);
      // No signed-in user at all (a wiring mistake): still an answer
      expect((await run(handler, {})).res.statusCode).toBe(500);
    }
  });
});

describe('the owner’s store page settings', () => {
  const { getStorefront } = require('../venues/venueStorefrontController');

  test('answers 500 instead of hanging when building the answer throws', async () => {
    const venue = { venueId: 'v1', slug: 'caffeena' };
    Object.defineProperty(venue, 'storefront', { get() { throw new Error('bad doc'); }, enumerable: true });
    const { res } = await run(getStorefront, { user: { uid: 'wes' }, venue });
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ success: false, error: 'Failed to load storefront' });
  });

  test('the usual answer is unchanged', async () => {
    const { res } = await run(getStorefront, { user: { uid: 'wes' }, venue: { venueId: 'v1', slug: 'caffeena', name: 'Caffeena' } });
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
  });
});

describe('the App Attest monitor', () => {
  const monitor = require('../../middleware/appAttestMonitor');

  test('a checker that throws lets the request through (a monitor never refuses for its own fault)', async () => {
    mockAttest.checkRequest.mockRejectedValue(new Error('firestore down'));
    const req = { user: { uid: 'wes' } };
    const { res, next } = await run(monitor, req);
    expect(next).toHaveBeenCalledWith();
    expect(res.headersSent).toBe(false);
  });

  test('the usual path is unchanged, enforcing or not', async () => {
    mockAttest.checkRequest.mockResolvedValue({ status: 'missing', reason: 'no_assertion' });
    expect((await run(monitor, { user: { uid: 'wes' } })).next).toHaveBeenCalledWith();
    mockAttest.enforcing.mockReturnValueOnce(true);
    const refused = await run(monitor, { user: { uid: 'wes' } });
    expect(refused.res.statusCode).toBe(403);
    expect(refused.res.body.code).toBe('APP_ATTEST_REQUIRED');
    expect(refused.next).not.toHaveBeenCalled();
  });
});

describe('GET /readiness', () => {
  test('answers 503 instead of hanging when the check itself throws', async () => {
    const readiness = require('../../services/readiness');
    const res = { code: 200, body: null, headersSent: false, set() { throw new Error('boom'); }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await readiness.readinessHandler({}, res);
    expect(res.code).toBe(503);
    expect(res.body.ready).toBe(false);
  });
});
