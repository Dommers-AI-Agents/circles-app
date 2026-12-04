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
