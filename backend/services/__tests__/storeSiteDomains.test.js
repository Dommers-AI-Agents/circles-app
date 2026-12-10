// A store's own domain for its website (Wes, 2026-12-10)
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');

const db = new FakeFirestore();
const domains = require('../storeSiteDomains');
const slugs = require('../venueSlugService');

const venue = (id, data) => db.collection('stickerVenues').doc(id).set({ active: true, ...data }); // the fake keeps one store for every collection

beforeEach(() => { process.env.STORE_SITE_DOMAINS = '1'; domains.clearCache(); });
afterAll(() => { delete process.env.STORE_SITE_DOMAINS; });

describe('what counts as a store domain', () => {
  test('tidies what a person would type', () => {
    expect(domains.normalizeDomain('https://WWW.SalsBakery.com/')).toBe('www.salsbakery.com');
    expect(domains.normalizeDomain(' salsbakery.com. ')).toBe('salsbakery.com');
    expect(domains.normalizeDomain('order.sals-bakery.co.uk/menu')).toBe('order.sals-bakery.co.uk');
  });
  test('refuses our own hosts, platforms, addresses and nonsense', () => {
    for (const bad of ['', 'localhost', 'salsbakery', '203.0.113.9', '2001:db8::1', 'sals.com:8080', 'user@sals.com',
      'favcircles.com', 'sals.favcircles.com', 'x.run.app', 'a..com', '-bad.com', 'sals bakery.com', 'sals.123', `${'a'.repeat(64)}.com`]) {
      expect(() => domains.normalizeDomain(bad)).toThrow(expect.objectContaining({ status: 400, code: 'bad_domain' }));
    }
  });
});

describe('which store a domain is', () => {
  test('a domain works once added; the store’s links move only when it goes live', async () => {
    await venue('v1', { slug: 'sals-bakery' });
    expect(await domains.storeForDomain('www.salsbakery.com', { db })).toBeNull();
    domains.clearCache();
    expect(await domains.addDomain('v1', 'WWW.salsbakery.com', { db })).toEqual({ host: 'www.salsbakery.com', alias: false, cnameTarget: 'sites.favcircles.com' });
    expect(await domains.storeForDomain('www.salsbakery.com', { db })).toEqual({ slug: 'sals-bakery', venueId: 'v1', host: 'www.salsbakery.com', mainHost: 'www.salsbakery.com' });
    const before = (await db.collection('stickerVenues').doc('v1').get()).data();
    expect(slugs.venuePageUrl(before)).toBe(slugs.pageUrl('sals-bakery'));
    await domains.goLive('v1', 'www.salsbakery.com', { db });
    const after = (await db.collection('stickerVenues').doc('v1').get()).data();
    expect(slugs.venuePageUrl(after)).toBe('https://www.salsbakery.com');
    process.env.STORE_SITE_DOMAINS = '';
    expect(slugs.venuePageUrl(after)).toBe(slugs.pageUrl('sals-bakery')); // switch off: the FavCircles address again
  });

  test('an alias redirects to the main domain', async () => {
    await domains.addDomain('v1', 'salsbakery.com', { alias: true, db });
    expect(await domains.storeForDomain('salsbakery.com', { db })).toMatchObject({ slug: 'sals-bakery', mainHost: 'www.salsbakery.com' });
    await expect(domains.goLive('v1', 'salsbakery.com', { db })).rejects.toMatchObject({ code: 'domain_is_alias' });
    expect((await domains.domainsOf('v1', { db })).map((d) => d.host)).toEqual(['www.salsbakery.com', 'salsbakery.com']);
  });

  test('one domain, one store', async () => {
    await venue('v2', { slug: 'other-store' });
    await expect(domains.addDomain('v2', 'www.salsbakery.com', { db })).rejects.toMatchObject({ status: 409, code: 'domain_taken' });
    await expect(domains.addDomain('nope', 'www.new.com', { db })).rejects.toMatchObject({ status: 404 });
    await expect(domains.goLive('v2', 'www.salsbakery.com', { db })).rejects.toMatchObject({ status: 404 });
  });

  test('a closed store’s domain answers nothing; misses are remembered for a minute', async () => {
    await venue('v3', { slug: 'closed-store', active: false });
    await domains.addDomain('v3', 'www.closed.com', { db });
    expect(await domains.storeForDomain('www.closed.com', { db, now: 1000 })).toBeNull();
    await db.collection('stickerVenues').doc('v3').update({ active: true });
    expect(await domains.storeForDomain('www.closed.com', { db, now: 30000 })).toBeNull(); // still the remembered miss
    expect(await domains.storeForDomain('www.closed.com', { db, now: 62000 })).toMatchObject({ slug: 'closed-store' });
  });

  test('the page may post to itself only from a domain just answered for', async () => {
    expect(domains.isKnownOrigin('https://www.salsbakery.com')).toBe(false);
    await domains.storeForDomain('www.salsbakery.com', { db });
    expect(domains.isKnownOrigin('https://www.salsbakery.com')).toBe(true);
    expect(domains.isKnownOrigin('http://www.salsbakery.com')).toBe(false);
    expect(domains.isKnownOrigin('https://www.salsbakery.com.evil.example')).toBe(false);
    expect(domains.isKnownOrigin('https://unknown.example')).toBe(false);
  });

  test('removing the main domain puts the store’s links back', async () => {
    expect(await domains.removeDomain('www.salsbakery.com', { db })).toMatchObject({ removed: true, venueId: 'v1' });
    expect((await db.collection('stickerVenues').doc('v1').get()).data().siteDomain).toBeNull();
    expect(await domains.storeForDomain('www.salsbakery.com', { db })).toBeNull();
    expect(await domains.removeDomain('www.salsbakery.com', { db })).toMatchObject({ removed: false });
  });
});
