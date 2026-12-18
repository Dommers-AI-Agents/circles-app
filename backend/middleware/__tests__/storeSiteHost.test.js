// A store's own address, <slug>.favcircles.com (Wes, 2026-12-04): the sites
// Worker's headers count only with the key.
const { readSiteRequest, sitePath, storeSiteHost } = require('../storeSiteHost');

const KEY = 'k'.repeat(32);
const headers = (extra = {}) => ({ 'x-fc-site-key': KEY, 'x-fc-site-host': 'sals-coffee.favcircles.com', 'x-fc-client-ip': '203.0.113.9', ...extra });

describe('who the request says it is', () => {
  test('with the key: the store, its host and the visitor', () => {
    expect(readSiteRequest(headers(), KEY)).toEqual({ slug: 'sals-coffee', host: 'sals-coffee.favcircles.com', clientIp: '203.0.113.9' });
    expect(readSiteRequest(headers({ 'x-fc-client-ip': 'not an ip' }), KEY).clientIp).toBeNull();
    expect(readSiteRequest(headers({ 'x-fc-client-ip': '2001:db8::1' }), KEY).clientIp).toBe('2001:db8::1');
  });
  test('without the key the headers mean nothing', () => {
    expect(readSiteRequest(headers({ 'x-fc-site-key': 'wrong' }), KEY)).toBeNull();
    expect(readSiteRequest(headers({ 'x-fc-site-key': undefined }), KEY)).toBeNull();
  });
  test('no key set, or a short one: off, even when the header is missing or empty too', () => {
    expect(readSiteRequest(headers({ 'x-fc-site-key': '' }), '')).toBeNull();
    expect(readSiteRequest(headers({ 'x-fc-site-key': undefined }), undefined)).toBeNull();
    expect(readSiteRequest(headers({ 'x-fc-site-key': 'short' }), 'short')).toBeNull();
  });
  test('only a store host', () => {
    for (const host of ['api.favcircles.com', 'mcp.favcircles.com', 'favcircles.com', 'sals-coffee.example.com', '']) {
      expect(readSiteRequest(headers({ 'x-fc-site-host': host }), KEY)).toBeNull();
    }
  });
});

test('paths on a store host: "/" is the store, the rest is the ordering router', () => {
  expect(sitePath('/', 'sals-coffee')).toBe('/order/sals-coffee');
  expect(sitePath('/?utm=x', 'sals-coffee')).toBe('/order/sals-coffee?utm=x');
  expect(sitePath('/o/abc12345?t=tok', 'sals-coffee')).toBe('/order/o/abc12345?t=tok');
  expect(sitePath('/sals-coffee/orders', 'sals-coffee')).toBe('/order/sals-coffee/orders');
  expect(sitePath('/api/orders/abc12345', 'sals-coffee')).toBe('/order/api/orders/abc12345');
  expect(sitePath('/api/auth/login', 'sals-coffee')).toBe('/order/api/auth/login'); // never the app's API
  expect(sitePath('/public/order-page.js', 'sals-coffee')).toBe('/public/order-page.js');
  expect(sitePath('/sitemap.xml', 'sals-coffee')).toBe('/order/sitemap.xml');
});

test('the middleware marks a keyed request and leaves any other alone', () => {
  process.env.SITE_PROXY_KEY = KEY;
  const keyed = { headers: headers(), url: '/' };
  storeSiteHost(keyed, {}, () => {});
  expect(keyed).toMatchObject({ siteSlug: 'sals-coffee', siteHost: 'sals-coffee.favcircles.com', siteClientIp: '203.0.113.9', orderHost: true, url: '/order/sals-coffee' });
  const plain = { headers: headers({ 'x-fc-site-key': 'nope' }), url: '/api/users/me' };
  storeSiteHost(plain, {}, () => {});
  expect(plain.url).toBe('/api/users/me');
  expect(plain.siteSlug).toBeUndefined();
  delete process.env.SITE_PROXY_KEY;
  const off = { headers: headers(), url: '/' };
  storeSiteHost(off, {}, () => {});
  expect(off.siteSlug).toBeUndefined();
});

describe('a store’s own domain', () => {
  const domains = require('../../services/storeSiteDomains');
  const res = () => {
    const r = { headers: {} };
    r.status = (s) => { r.statusCode = s; return r; };
    r.set = (h) => { Object.assign(r.headers, typeof h === 'string' ? {} : h); return r; };
    r.send = (b) => { r.body = b; return r; };
    r.redirect = (s, to) => { r.statusCode = s; r.location = to; return r; };
    return r;
  };
  const run = (req, r) => new Promise((resolve) => {
    const done = r.send; const red = r.redirect;
    r.send = (b) => { done(b); resolve('sent'); return r; };
    r.redirect = (s, to) => { red(s, to); resolve('redirect'); return r; };
    storeSiteHost(req, r, () => resolve('next'));
  });
  let spy;
  beforeEach(() => {
    process.env.SITE_PROXY_KEY = KEY; process.env.STORE_SITE_DOMAINS = '1';
    spy = jest.spyOn(domains, 'storeForDomain').mockImplementation(async (host) => ({
      'www.salsbakery.com': { slug: 'sals-coffee', venueId: 'v1', host: 'www.salsbakery.com', mainHost: 'www.salsbakery.com' },
      'salsbakery.com': { slug: 'sals-coffee', venueId: 'v1', host: 'salsbakery.com', mainHost: 'www.salsbakery.com' }
    }[host] || null));
  });
  afterEach(() => { spy.mockRestore(); delete process.env.SITE_PROXY_KEY; delete process.env.STORE_SITE_DOMAINS; });

  test('is that store, at "/"', async () => {
    const req = { headers: headers({ 'x-fc-site-host': 'www.salsbakery.com' }), url: '/?x=1' };
    expect(await run(req, res())).toBe('next');
    expect(req).toMatchObject({ siteSlug: 'sals-coffee', siteHost: 'www.salsbakery.com', orderHost: true, url: '/order/sals-coffee?x=1' });
  });
  test('the other domain redirects to the main one, keeping the path', async () => {
    const r = res();
    expect(await run({ headers: headers({ 'x-fc-site-host': 'salsbakery.com' }), url: '/menu?x=1' }, r)).toBe('redirect');
    expect(r).toMatchObject({ statusCode: 301, location: 'https://www.salsbakery.com/menu?x=1' });
  });
  test('a domain nobody set up is not found, and never reaches the app', async () => {
    const r = res();
    expect(await run({ headers: headers({ 'x-fc-site-host': 'www.unknown.com' }), url: '/api/users/me' }, r)).toBe('sent');
    expect(r.statusCode).toBe(404);
  });
  test('switched off: not found without a lookup', async () => {
    delete process.env.STORE_SITE_DOMAINS;
    const r = res();
    expect(await run({ headers: headers({ 'x-fc-site-host': 'www.salsbakery.com' }), url: '/' }, r)).toBe('sent');
    expect(r.statusCode).toBe(404);
    expect(spy).not.toHaveBeenCalled();
  });
  test('without the key a foreign host header means nothing', async () => {
    const req = { headers: headers({ 'x-fc-site-host': 'www.salsbakery.com', 'x-fc-site-key': 'nope' }), url: '/api/users/me' };
    expect(await run(req, res())).toBe('next');
    expect(req.siteSlug).toBeUndefined();
    expect(req.url).toBe('/api/users/me');
  });
  // Security review 2026-12-18: the Worker forwards every <label>.favcircles.com
  // with the key; a name that is no store's and no share address used to get
  // the whole app (API included) on that host
  test('a keyed host of ours that is nobody\'s site is not found, and never looked up as a store domain', async () => {
    for (const host of ['api.favcircles.com', 'favcircles.com', 'mcp.favcircles.com', 'login.favcircles.com', 'admin.favcircles.com', 'help.favcircles.com', 'a.b.favcircles.com', '']) {
      for (const url of ['/x', '/api/auth/login', '/', '/public/admin.html']) {
        const req = { headers: headers({ 'x-fc-site-host': host }), url };
        const r = res();
        expect(await run(req, r)).toBe('sent');
        expect(r.statusCode).toBe(404);
        expect(req.siteSlug).toBeUndefined();
      }
    }
    expect(spy).not.toHaveBeenCalled();
  });
  test('the same host names without the key mean nothing (a direct request is the API as ever)', async () => {
    for (const host of ['login.favcircles.com', 'api.favcircles.com']) {
      const req = { headers: headers({ 'x-fc-site-host': host, 'x-fc-site-key': 'nope' }), url: '/api/users/me' };
      expect(await run(req, res())).toBe('next');
      expect(req.url).toBe('/api/users/me');
      expect(req.siteClientIp).toBeUndefined();
    }
    expect(await run({ headers: {}, url: '/api/users/me' }, res())).toBe('next');
    expect(spy).not.toHaveBeenCalled();
  });
});

// The addresses shared links carry (Wes, 2026-12-17)
describe('a share address (places., reels. …)', () => {
  const run = (host, { method = 'GET', url = '/place/abc', key = KEY } = {}) => {
    const old = process.env.SITE_PROXY_KEY;
    process.env.SITE_PROXY_KEY = KEY;
    const req = { headers: { 'x-fc-site-key': key, 'x-fc-site-host': host, 'x-fc-client-ip': '203.0.113.9' }, method, url };
    const sent = [];
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, set() { return this; }, send(b) { sent.push(b); return this; } };
    let nexted = false;
    storeSiteHost(req, res, () => { nexted = true; });
    process.env.SITE_PROXY_KEY = old;
    return { req, res, sent, nexted };
  };

  test('is not a store: the page answers as it is, and its card names the address asked', () => {
    for (const label of ['places', 'circles', 'friends', 'moments', 'reels', 'widgets']) {
      const { req, res, sent, nexted } = run(`${label}.favcircles.com`);
      expect(nexted).toBe(true);
      expect(req.siteSlug).toBeUndefined();
      expect(req.url).toBe('/place/abc');
      expect(req.shareHost).toBe(`https://${label}.favcircles.com`);
      res.send('<meta property="og:url" content="https://api.favcircles.com/place/abc"><a href="https://api.favcircles.com/place/abc">x</a>');
      expect(sent[0]).toBe(`<meta property="og:url" content="https://${label}.favcircles.com/place/abc"><a href="https://api.favcircles.com/place/abc">x</a>`);
    }
    expect(run('reels.favcircles.com').req.reelsHost).toBe(true);
  });

  test('never serves the app\'s API or takes writes', () => {
    expect(run('places.favcircles.com', { url: '/api/auth/login', method: 'POST' }).res.statusCode).toBe(404);
    expect(run('places.favcircles.com', { url: '/api/places/x' }).nexted).toBe(false);
    expect(run('places.favcircles.com', { url: '/place/abc', method: 'DELETE' }).nexted).toBe(false);
    expect(run('places.favcircles.com', { url: '/public/t', method: 'POST' }).nexted).toBe(true);
  });

  // Express matches paths in any letter case, so the block must too (security review 2026-12-18)
  test('the API block reads the path as the router does: any case, encoded, doubled slashes', () => {
    for (const url of ['/API/auth/login', '/Api/places/x', '/aPi', '/API?x=1', '//api/users/me', '/%61pi/users/me', '/%41PI/users/me', '/api%2Fusers', '/%zz']) {
      const out = run('places.favcircles.com', { url });
      expect(out.nexted).toBe(false);
      expect(out.res.statusCode).toBe(404);
    }
    // Pages whose names only start like it still answer
    expect(run('places.favcircles.com', { url: '/apix/abc' }).nexted).toBe(true);
    expect(run('places.favcircles.com', { url: '/place/api' }).nexted).toBe(true);
  });

  test('the visitor is the one the Worker saw, as on a store\'s address', () => {
    expect(run('places.favcircles.com').req.siteClientIp).toBe('203.0.113.9');
    expect(run('places.favcircles.com', { key: 'wrong' }).req.siteClientIp).toBeUndefined();
  });

  test('without the Worker\'s key the host header means nothing', () => {
    expect(run('places.favcircles.com', { key: 'wrong' }).req.shareHost).toBeUndefined();
  });
});
