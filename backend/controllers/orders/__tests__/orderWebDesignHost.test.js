// A store's own design is shown on the store's own address only (security
// review 2026-12-18): not on the API's host, the web app's, or the shared
// ordering host.
const KEY = 'k'.repeat(32);
const mockPage = { value: null };
const mockDesign = { value: null };
jest.mock('../../../services/orders/webOrderService', () => ({
  pageFor: async () => mockPage.value,
  projection: () => ({ slug: 'sals-coffee', name: 'Sal’s', menu: { sections: [] }, ordering: null }),
  siteProjection: async () => ({})
}));
jest.mock('../../../services/storeSiteDesignService', () => ({
  previewVenue: (token) => (token === 'good-token' ? 'v1' : null),
  designForPage: async (venue, { previewToken }) => (mockDesign.value === 'draft' ? (previewToken === 'good-token' ? { html: '<p>draft</p>', preview: true, blocks: [] } : null) : mockDesign.value),
  applyToPage: (p, design) => (design ? { ...p, design } : p)
}));
jest.mock('../../../views/orderPage', () => ({
  renderOrderPage: (p) => (p.design ? `DESIGNED ${p.design.html}` : 'STANDARD'),
  renderNotFound: () => 'NOT FOUND',
  renderPausedPage: () => 'PAUSED'
}));
jest.mock('../../../services/storeSiteDesign', () => ({ designCsp: (current) => current }));

const controller = require('../orderWebController');
const { designRedirect, ownSiteUrl } = require('../../../services/storeSiteOwnHost');

const venue = { venueId: 'v1', slug: 'sals-coffee', venueName: 'Sal’s' };
const design = { html: '<h1>Mine</h1>', blocks: [] };

async function open(req) {
  const res = {
    statusCode: 200, headers: {}, body: null, redirected: null,
    set(k, v) { this.headers[k.toLowerCase()] = v; return this; },
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    getHeader(k) { return this.headers[k.toLowerCase()]; },
    status(c) { this.statusCode = c; return this; },
    send(b) { this.body = b; return this; },
    redirect(code, to) { this.statusCode = code; this.redirected = to; return this; }
  };
  const url = req.url || '/order/sals-coffee';
  await controller.page({ params: { slug: 'sals-coffee' }, query: {}, originalUrl: url, get: () => 'api.favcircles.com', ...req }, res);
  return res;
}

const env = { ...process.env };
beforeEach(() => {
  process.env.SITE_PROXY_KEY = KEY;
  delete process.env.STORE_SITE_HOSTS;
  delete process.env.STORE_SITE_DOMAINS;
  mockPage.value = { venue, place: {}, live: true, ordering: null, store: {} };
  mockDesign.value = design;
});
afterAll(() => { process.env = env; });

describe('the rule', () => {
  const base = { hasDesign: true, venue, slug: 'sals-coffee' };
  const on = { SITE_PROXY_KEY: KEY };
  test('the standard page is answered wherever it is asked', () => {
    expect(designRedirect({ ...base, hasDesign: false }, on)).toBeNull();
    expect(designRedirect({ ...base, hasDesign: false, orderHost: true }, on)).toBeNull();
  });
  test('a design answers on the store\'s own address, and is sent there from anywhere else', () => {
    expect(designRedirect({ ...base, siteSlug: 'sals-coffee' }, on)).toBeNull();
    expect(designRedirect({ ...base }, on)).toBe('https://sals-coffee.favcircles.com/');
    expect(designRedirect({ ...base, orderHost: true }, on)).toBe('https://sals-coffee.favcircles.com/');
    expect(designRedirect({ ...base, siteSlug: 'another-store' }, on)).toBe('https://sals-coffee.favcircles.com/');
    expect(designRedirect({ ...base, search: '?preview=abc&x=1' }, on)).toBe('https://sals-coffee.favcircles.com/?preview=abc&x=1');
    expect(designRedirect({ ...base, search: 'javascript:1' }, on)).toBe('https://sals-coffee.favcircles.com/');
  });
  test('never to the shared ordering host while stores have addresses, whatever address owners are given', () => {
    process.env.STORE_SITE_HOSTS = '';
    expect(designRedirect({ ...base, orderHost: true }, on)).not.toContain('order.favcircles.com');
  });
  test('a store\'s own domain is its address once domains are on', () => {
    process.env.STORE_SITE_DOMAINS = '1';
    expect(ownSiteUrl({ siteDomain: 'www.salsbakery.com' }, 'sals-coffee')).toBe('https://www.salsbakery.com');
    expect(designRedirect({ ...base, venue: { ...venue, siteDomain: 'www.salsbakery.com' } }, on)).toBe('https://www.salsbakery.com/');
    delete process.env.STORE_SITE_DOMAINS;
    expect(ownSiteUrl({ siteDomain: 'www.salsbakery.com' }, 'sals-coffee')).toBe('https://sals-coffee.favcircles.com');
  });
  test('no store addresses on this server: the design lives on the ordering host only, no loop', () => {
    expect(designRedirect({ ...base, orderHost: true }, {})).toBeNull();
    expect(designRedirect({ ...base }, {})).toBe('https://order.favcircles.com/sals-coffee');
    expect(designRedirect({ ...base, search: '?preview=t' }, { SITE_PROXY_KEY: 'short' })).toBe('https://order.favcircles.com/sals-coffee?preview=t');
  });
});

describe('GET /order/:slug', () => {
  test('on the API host or the web app\'s host a designed store is a redirect, never the owner\'s HTML', async () => {
    for (const host of ['api.favcircles.com', 'app.favcircles.com']) {
      const res = await open({ get: () => host });
      expect(res.statusCode).toBe(302);
      expect(res.redirected).toBe('https://sals-coffee.favcircles.com/');
      expect(res.body).toBeNull();
      expect(res.headers['cache-control']).toBe('no-store');
    }
  });
  test('on the shared ordering host too', async () => {
    const res = await open({ orderHost: true });
    expect(res.redirected).toBe('https://sals-coffee.favcircles.com/');
  });
  test('on the store\'s own address the design is shown', async () => {
    const res = await open({ siteSlug: 'sals-coffee', siteHost: 'sals-coffee.favcircles.com', orderHost: true });
    expect(res.redirected).toBeNull();
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('DESIGNED <h1>Mine</h1>');
  });
  test('a store with the standard page answers on every host as before', async () => {
    mockDesign.value = null;
    for (const req of [{}, { orderHost: true }, { siteSlug: 'sals-coffee', siteHost: 'sals-coffee.favcircles.com', orderHost: true }]) {
      const res = await open(req);
      expect(res.redirected).toBeNull();
      expect(res.body).toBe('STANDARD');
    }
  });
  test('a draft\'s preview link opened on the ordering host lands on the store\'s address with the link kept', async () => {
    mockDesign.value = 'draft';
    const url = '/order/sals-coffee?preview=good-token';
    const away = await open({ orderHost: true, query: { preview: 'good-token' }, url });
    expect(away.redirected).toBe('https://sals-coffee.favcircles.com/?preview=good-token');
    const there = await open({ siteSlug: 'sals-coffee', siteHost: 'sals-coffee.favcircles.com', orderHost: true, query: { preview: 'good-token' }, url });
    expect(there.body).toBe('DESIGNED <p>draft</p>');
    // Without the link the draft is not a design: the standard page, here
    expect((await open({ orderHost: true })).body).toBe('STANDARD');
  });
  test('an online store waiting for approval: its owner\'s preview link still opens it, nobody else finds it', async () => {
    mockPage.value = { venue, place: {}, live: true, ordering: null, store: { online: true, reachable: false, preview: true, status: 'pending' } };
    mockDesign.value = 'draft';
    const stranger = await open({ orderHost: true });
    expect(stranger.statusCode).toBe(404);
    expect(stranger.redirected).toBeNull();
    const url = '/order/sals-coffee?preview=good-token';
    const owner = await open({ orderHost: true, query: { preview: 'good-token' }, url });
    expect(owner.redirected).toBe('https://sals-coffee.favcircles.com/?preview=good-token');
    const onSite = await open({ siteSlug: 'sals-coffee', siteHost: 'sals-coffee.favcircles.com', orderHost: true, query: { preview: 'good-token' }, url });
    expect(onSite.statusCode).toBe(200);
    expect(onSite.body).toBe('DESIGNED <p>draft</p>');
    // A pending store with no draft yet: the standard page, with the link, wherever it is opened
    mockDesign.value = null;
    expect((await open({ orderHost: true, query: { preview: 'good-token' }, url })).body).toBe('STANDARD');
  });
});
