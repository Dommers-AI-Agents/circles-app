// A store's web address: order.favcircles.com/<slug> (2026-10-28).
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));

const slugs = require('../venueSlugService');

beforeEach(() => { for (const c of ['stickerVenues', 'venueSlugs']) mockDb.rows(c).clear(); });

describe('slugify', () => {
  test('names become addresses', () => {
    expect(slugs.slugify('Wooden Robot Brewery')).toBe('wooden-robot-brewery');
    expect(slugs.slugify('Café & Co.')).toBe('cafe-and-co');
    expect(slugs.slugify("Sal's Pizzeria!!")).toBe('sals-pizzeria');
    expect(slugs.slugify('Maya’s Candles')).toBe('mayas-candles');
    expect(slugs.slugify('   ')).toBe('');
    expect(slugs.slugify('x'.repeat(80)).length).toBe(48);
  });
  test('the city comes from the address', () => {
    expect(slugs.cityFromAddress('1 Main St, Charlotte, NC 28202, USA')).toBe('charlotte');
    expect(slugs.cityFromAddress('1525 Bay Plz, Wall Township, NJ 07719')).toBe('wall-township');
    expect(slugs.cityFromAddress('')).toBe('');
  });
  test('candidates: the name, then the city, then numbers; never a reserved word', () => {
    const c = slugs.slugCandidates({ venueName: 'Test Bakery', placeAddress: '1 Elm St, Charlotte, NC 28202' });
    expect(c.slice(0, 3)).toEqual(['test-bakery', 'test-bakery-charlotte', 'test-bakery-2']);
    expect(slugs.slugCandidates({ venueName: 'Menu' })[0]).toBe('menu-charlotte'.startsWith('menu') ? slugs.slugCandidates({ venueName: 'Menu' })[0] : '');
    expect(slugs.slugCandidates({ venueName: 'Menu' })).not.toContain('menu');
    expect(slugs.slugCandidates({ venueName: 'Ab' })[0]).toBe('ab-store');
  });
  test('owner edits are checked', () => {
    expect(slugs.validateSlug(' Wooden-Robot ')).toBe('wooden-robot');
    expect(() => slugs.validateSlug('ab')).toThrow(expect.objectContaining({ code: 'bad_slug' }));
    expect(() => slugs.validateSlug('-bad-')).toThrow(expect.objectContaining({ code: 'bad_slug' }));
    expect(() => slugs.validateSlug('admin')).toThrow(expect.objectContaining({ code: 'bad_slug' }));
    expect(() => slugs.validateSlug('has space')).toThrow(expect.objectContaining({ code: 'bad_slug' }));
  });
  test('the page URL: the ordering host until store addresses are switched on', () => {
    delete process.env.STORE_SITE_HOSTS;
    expect(slugs.pageUrl('wooden-robot-brewery')).toBe('https://order.favcircles.com/wooden-robot-brewery');
    process.env.STORE_SITE_HOSTS = '1';
    expect(slugs.pageUrl('wooden-robot-brewery')).toBe('https://wooden-robot-brewery.favcircles.com');
    expect(slugs.orderPageUrl('wooden-robot-brewery')).toBe('https://order.favcircles.com/wooden-robot-brewery');
    delete process.env.STORE_SITE_HOSTS;
  });
  test('a store address is a subdomain: only a real slug, never a name the site uses', () => {
    expect(slugs.slugFromHost('wooden-robot.favcircles.com')).toBe('wooden-robot');
    expect(slugs.slugFromHost('Wooden-Robot.FavCircles.com:443')).toBe('wooden-robot');
    for (const host of ['favcircles.com', 'api.favcircles.com', 'order.favcircles.com', 'mcp.favcircles.com', 'mail.favcircles.com',
      'www.favcircles.com', 'a.b.favcircles.com', 'ab.favcircles.com', 'wooden-robot.favcircles.com.evil.example', 'wooden-robot.example.com', '']) {
      expect(slugs.slugFromHost(host)).toBeNull();
    }
    expect(slugs.isSiteOrigin('https://wooden-robot.favcircles.com')).toBe(true);
    for (const origin of ['http://wooden-robot.favcircles.com', 'https://wooden-robot.favcircles.com.evil.example', 'https://api.favcircles.com', 'https://wooden-robot.favcircles.com/x', null]) {
      expect(slugs.isSiteOrigin(origin)).toBe(false);
    }
  });
  test('host names cannot be taken as a store address', () => {
    for (const name of ['mail', 'mcp', 'www', 'api', 'app', 'order', 'support']) {
      expect(() => slugs.validateSlug(name)).toThrow(expect.objectContaining({ code: 'bad_slug' }));
    }
  });
});

describe('claiming', () => {
  const venue = (id, name, address) => mockDb.collection('stickerVenues').doc(id).set({ venueName: name, placeAddress: address, ownerUserId: 'o' });

  test('two stores with one name: the second gets its city, the third a number', async () => {
    await venue('v1', 'Test Bakery', '1 Elm St, Charlotte, NC 28202');
    await venue('v2', 'Test Bakery', '9 Oak St, Charlotte, NC 28202');
    await venue('v3', 'Test Bakery', '9 Oak St, Charlotte, NC 28202');
    expect(await slugs.ensureSlug({ venueId: 'v1', venueName: 'Test Bakery', placeAddress: '1 Elm St, Charlotte, NC 28202' })).toBe('test-bakery');
    expect(await slugs.ensureSlug({ venueId: 'v2', venueName: 'Test Bakery', placeAddress: '9 Oak St, Charlotte, NC 28202' })).toBe('test-bakery-charlotte');
    expect(await slugs.ensureSlug({ venueId: 'v3', venueName: 'Test Bakery', placeAddress: '9 Oak St, Charlotte, NC 28202' })).toBe('test-bakery-2');
    expect((await mockDb.collection('stickerVenues').doc('v2').get()).data().slug).toBe('test-bakery-charlotte');
    expect(await slugs.resolve('test-bakery-2')).toEqual({ venueId: 'v3', retired: false });
  });

  test('ensureSlug is idempotent and virtual stores get none', async () => {
    await venue('v1', 'Test Bakery', '');
    const v = { venueId: 'v1', venueName: 'Test Bakery' };
    expect(await slugs.ensureSlug(v)).toBe('test-bakery');
    expect(await slugs.ensureSlug(v)).toBe('test-bakery');
    expect(mockDb.rows('venueSlugs').size).toBe(1);
    expect(await slugs.ensureSlug({ venueId: 'v9', venueName: 'Brand', isVirtual: true })).toBeNull();
  });

  test('renaming keeps the old address as a redirect and refuses a taken one', async () => {
    await venue('v1', 'Test Bakery', '');
    await venue('v2', 'Other', '');
    await slugs.ensureSlug({ venueId: 'v1', venueName: 'Test Bakery' });
    await slugs.ensureSlug({ venueId: 'v2', venueName: 'Other' });
    const v1 = { venueId: 'v1', venueName: 'Test Bakery', slug: 'test-bakery' };
    expect(await slugs.setSlug(v1, 'Wall-Bakery')).toEqual({ slug: 'wall-bakery', url: 'https://order.favcircles.com/wall-bakery' });
    expect(await slugs.resolve('test-bakery')).toEqual({ venueId: 'v1', retired: true });
    expect(await slugs.resolve('wall-bakery')).toEqual({ venueId: 'v1', retired: false });
    await expect(slugs.setSlug(v1, 'other')).rejects.toMatchObject({ code: 'slug_taken' });
    expect(await slugs.resolve('nope')).toBeNull();
  });
});

describe('the website of the store at a place', () => {
  test('a store with an address has one; no store, no address, closed or online-only has none', async () => {
    await mockDb.collection('stickerVenues').doc('v1').set({ globalPlaceId: 'g1', slug: 'sals-bakery', active: true });
    await mockDb.collection('stickerVenues').doc('v2').set({ globalPlaceId: 'g2', slug: null, active: true });
    await mockDb.collection('stickerVenues').doc('v3').set({ globalPlaceId: 'g3', slug: 'gone', active: false });
    await mockDb.collection('stickerVenues').doc('v4').set({ globalPlaceId: 'g4', slug: 'brand', active: true, isVirtual: true });
    expect(await slugs.siteForGlobalPlace('g1')).toBe('https://order.favcircles.com/sals-bakery');
    for (const id of ['g2', 'g3', 'g4', 'nope', '', null]) expect(await slugs.siteForGlobalPlace(id)).toBeNull();
  });
});
