// The store's website (Wes, 2026-11-09): every Business store has a page;
// its sections come from what the owner already keeps; the sitemap lists
// the public ones; web guests join the waitlist by email.
const { FakeFirestore, FakeFieldValue: MockFieldValue } = require('../../__fixtures__/fakeFirestore');

const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb, FieldValue: MockFieldValue, admin: { firestore: { FieldValue: MockFieldValue } } }));
const mockLive = { value: true };
const mockNeverStarted = { value: true };
jest.mock('../ownerSubscriptionService', () => ({
  isVenueBusinessLive: async () => mockLive.value,
  venueLoyaltyStatus: async () => ({ active: mockLive.value, reason: mockLive.value ? 'owner_premium' : 'lapsed' }),
  loyaltyNeverStarted: async () => mockNeverStarted.value
}));
jest.mock('../../config/secrets', () => ({ jwtSecret: () => 'test-secret-test-secret-test-secret' }));
const mockMails = [];
jest.mock('../emailService', () => ({ sendEmail: async (m) => { mockMails.push(m); return {}; } }));
const mockPushes = [];
jest.mock('../notifyQuiet', () => ({ sendInBackground: (uid, n) => mockPushes.push({ uid, ...n }) }));
jest.mock('../venueHelpers', () => {
  const actual = jest.requireActual('../venueHelpers');
  return { ...actual, venueGlobalPlaceId: async (v) => v.globalPlaceId || null, venueManagerIds: (v) => v.managerUserIds || [] };
});

const web = require('../orders/webOrderService');
const pages = require('../../views/orderPage');
const waitlist = require('../waitlistService');

const NOW = new Date('2026-11-09T18:00:00.000Z');
const VENUE = {
  venueId: 'v1', venueName: "Sal's Coffee", placeAddress: '1 Elm St, Charlotte, NC 28202', category: 'cafe', active: true,
  ownerUserId: 'owner', globalPlaceId: 'gp1', slug: 'sals-coffee', earnRate: 25,
  offers: [{ offerId: 'o1', title: 'Free coffee', pointsCost: 100, active: true }, { offerId: 'o2', title: 'Half-price bagel', pointsCost: 60, active: true }],
  announcements: [
    { announcementId: 'a1', title: 'Live music', message: 'Jazz trio', expiresAt: '2099-12-01T00:00:00.000Z', event: { startsAt: '2099-11-13T19:00:00.000Z', localDate: 'Fri, Nov 13', localTime: '7:00 PM', isFree: true } },
    { announcementId: 'a2', title: 'New fall menu', message: 'Pumpkin everything' },
    { announcementId: 'a3', title: 'Gone', message: 'old', expiresAt: '2026-01-01T00:00:00.000Z' }
  ],
  storefront: { menu: { sections: [] }, actions: { reserve: 'https://resy.example/sals', order: 'https://order.example', catering: null, hide: ['order'] } },
  waitlist: { enabled: true, quoteMinutes: 20 },
  insightsCache: { '30d': { at: NOW.toISOString(), data: { score: { average: 8.4, ratings: 12, recommend: 9 } } } }
};
const PLACE = {
  description: 'Third-wave coffee and fresh bagels since 2019.',
  coverPhotoUrl: 'https://img/cover.jpg',
  photos: [{ id: 'p1', url: 'https://img/1.jpg' }, { id: 'p2', url: 'https://img/cover.jpg' }, { id: 'p3', url: 'https://img/private.jpg', isPrivate: true }, { id: 'p4', url: 'https://img/gone.jpg', removedAt: 'x' }],
  location: { type: 'Point', coordinates: [-80.84, 35.22] },
  googleData: { rating: 4.6, userRatingsTotal: 212, phone: '(704) 555-0199', website: 'https://sals.example' }
};

beforeEach(async () => {
  for (const c of ['stickerVenues', 'venueSlugs', 'globalPlaces', 'users', 'waitlistEntries']) mockDb.rows(c).clear();
  mockMails.length = 0; mockPushes.length = 0; mockLive.value = true;
  await mockDb.collection('stickerVenues').doc('v1').set(VENUE);
  await mockDb.collection('stickerVenues').doc('v2').set({ ...VENUE, venueName: 'Demo', slug: 'demo-store', isTestStore: true });
  await mockDb.collection('stickerVenues').doc('v3').set({ ...VENUE, venueName: 'No slug', slug: null });
  await mockDb.collection('venueSlugs').doc('sals-coffee').set({ venueId: 'v1', retiredAt: null });
  await mockDb.collection('globalPlaces').doc('gp1').set(PLACE);
});

test('the website parts: about, public photos cover first, live announcements events first, score beside Google, earn, buttons minus hidden ones, waitlist, geo', async () => {
  const site = await web.siteProjection(VENUE, PLACE, { live: true });
  expect(site.description).toBe('Third-wave coffee and fresh bagels since 2019.');
  expect(site.photos).toEqual(['https://img/cover.jpg', 'https://img/1.jpg']);
  expect(site.announcements.map((a) => a.title)).toEqual(['Live music', 'New fall menu']);
  expect(site.announcements[0].event).toMatchObject({ localDate: 'Fri, Nov 13', localTime: '7:00 PM', isFree: true });
  expect(site.score).toEqual({ average: 8.4, ratings: 12, recommend: 9, google: { rating: 4.6, total: 212, url: null } });
  expect(site.earn).toMatchObject({ earnRate: 25, firstReward: { title: 'Half-price bagel', pointsCost: 60 } });
  expect(site.earn.offers.map((o) => o.title)).toEqual(['Half-price bagel', 'Free coffee']);
  expect(site.actions).toEqual([{ key: 'reserve', label: 'Reserve', url: 'https://resy.example/sals' }]);
  expect(site.waitlist).toEqual({ enabled: true, quoteMinutes: 20 });
  expect(site.location).toEqual({ latitude: 35.22, longitude: -80.84 });

  mockLive.value = false;
  const dark = await web.siteProjection(VENUE, PLACE, { live: false });
  expect(dark.earn).toBeNull();
  expect(dark.waitlist).toBeNull();
});

test('a store without a menu still has a page, and it renders every section with LocalBusiness data', async () => {
  const page = await web.pageFor('sals-coffee');
  expect(page).not.toBeNull();
  const p = { ...web.projection(page.venue, page.place, { live: page.live, ordering: page.ordering }), ...(await web.siteProjection(page.venue, page.place, { live: page.live })) };
  const html = pages.renderOrderPage(p, { base: '', canonicalUrl: 'https://order.favcircles.com/sals-coffee' });
  expect(html).toContain('<h1>Sal&#39;s Coffee</h1>');
  expect(html).toContain('Third-wave coffee');
  expect(html).toContain("What's on");
  expect(html).toContain('Live music');
  expect(html).not.toContain('>Gone<');
  expect(html).toContain('FavCircles score');
  expect(html).toContain('4.6★');
  expect(html).toContain('Scan the QR code at'); // joining is only from the store's QR page (2026-12-04)
  expect(html).not.toContain('<button type="submit" class="primary">Join the line');
  expect(html).toContain('store-waitlist.js');
  expect(html).toContain('Every visit earns 25 points');
  expect(html).toContain('href="https://resy.example/sals"');
  expect(html).toContain('"@type":"LocalBusiness"');
  expect(html).toContain('"ratingValue":4.6');
  expect(html).toContain('"latitude":35.22');
  expect(html).not.toContain('id="bar"'); // no menu: no ordering chrome
  expect(html).not.toMatch(/ownerUserId|insightsCache/);
});

test('the sitemap lists every store with a slug, on Business or not, never test stores', async () => {
  expect((await web.sitemapSlugs()).map((r) => r.slug)).toEqual(['sals-coffee']);
  mockLive.value = false;
  expect((await web.sitemapSlugs()).map((r) => r.slug)).toEqual(['sals-coffee']);
});

test('a store not on Business still has its page: no ordering, rewards or waitlist on it', async () => {
  mockLive.value = false;
  const page = await web.pageFor('sals-coffee');
  expect(page).toMatchObject({ live: false, ordering: null });
  const p = { ...web.projection(page.venue, page.place, { live: page.live, ordering: page.ordering }), ...(await web.siteProjection(page.venue, page.place, { live: page.live })) };
  const html = pages.renderOrderPage(p, { canonicalUrl: 'https://sals-coffee.favcircles.com' });
  expect(html).toContain("Sal&#39;s Coffee");
  expect(html).toContain('Third-wave coffee');
  expect(html).not.toContain('id="waitlist"');
  expect(html).not.toContain('Earn rewards here');
  expect(html).not.toContain('order-page.js');
});

test('a store whose Business ran out keeps its site behind "coming soon"; one that never started is shown', async () => {
  mockLive.value = false;
  mockNeverStarted.value = true;
  expect((await web.pageFor('sals-coffee')).paused).toBe(false);
  mockNeverStarted.value = false;
  const page = await web.pageFor('sals-coffee');
  expect(page.paused).toBe(true);
  const html = pages.renderPausedPage({ name: "Sal's Coffee", address: '1 Elm St, Charlotte, NC 28202', phone: '(704) 555-0199' });
  expect(html).toContain('This website is coming soon.');
  expect(html).toContain('comes back exactly as you left it');
  expect(html).toContain('name="robots" content="noindex"');
  expect(html).not.toContain('Third-wave coffee');
  mockLive.value = true;
  expect((await web.pageFor('sals-coffee')).paused).toBe(false);
  mockNeverStarted.value = true;
});

describe('the owner\'s choices about the page', () => {
  const sf = require('../venueStorefront');
  const MENU = { sections: [{ id: 's1', name: 'Coffee', items: [{ id: 'i1', name: 'Latte', price: '5' }] }] };
  const draw = async (site, extra = {}) => {
    const venue = { ...VENUE, ordering: { enabled: true, leadMinutes: 15 }, storefront: { ...VENUE.storefront, menu: MENU, site }, ...extra };
    const p = {
      ...web.projection(venue, PLACE, { live: true, ordering: { enabled: true, leadMinutes: 15, note: null } }),
      ...(await web.siteProjection(venue, PLACE, { live: true }))
    };
    return pages.renderOrderPage(p, { canonicalUrl: 'https://sals-coffee.favcircles.com' });
  };

  test('what is saved: trimmed text, known sections only, one block first', () => {
    expect(sf.normalizeSite({ headline: '  Charlotte\'s   friendliest cup ', tagline: '', hide: ['score', 'photos'], first: 'menu' })).toEqual({
      value: { headline: "Charlotte's friendliest cup", tagline: null, hide: ['photos', 'score'], first: 'menu' }, errors: []
    });
    expect(sf.normalizeSite({ hide: ['name'] }).errors[0]).toMatch(/hide takes/);
    expect(sf.normalizeSite({ first: 'about' }).errors[0]).toMatch(/first takes/);
    expect(sf.normalizeSite({ headline: 'x'.repeat(81) }).errors[0]).toMatch(/80 characters/);
    expect(sf.normalizeSite({}).value).toEqual({ headline: null, tagline: null, hide: [], first: null });
  });

  test('what is read is always whole, whatever is stored', () => {
    expect(sf.siteSettings({})).toEqual({ headline: null, tagline: null, hide: [], first: null });
    expect(sf.siteSettings({ storefront: { site: { headline: 7, hide: 'x', first: 'nope' } } })).toEqual({ headline: null, tagline: null, hide: [], first: null });
    expect(sf.ownerStorefront({ ...VENUE, storefront: { site: { headline: 'Hi' } } }).site.headline).toBe('Hi');
    expect(sf.ownerStorefront(VENUE).siteOptions.sections.map((x) => x.key)).toEqual(sf.SITE_SECTIONS);
  });

  test('the headline and tagline sit under the name; the name stays the title', async () => {
    const html = await draw({ headline: 'Friendliest <cup> in town', tagline: 'Roasted here every morning.' });
    expect(html).toContain('<h1>Sal&#39;s Coffee</h1>');
    expect(html).toContain('<p class="headline">Friendliest &lt;cup&gt; in town</p>');
    expect(html).toContain('<p class="tagline">Roasted here every morning.</p>');
    expect(html).toMatch(/<title>Order from Sal&#39;s Coffee<\/title>/);
    expect(html).toContain('"name":"Sal\'s Coffee"');
  });

  test('a hidden section is gone from the page and from what search engines are told', async () => {
    const all = await draw({});
    expect(all).toContain('class="score"');
    expect(all).toContain('aggregateRating');
    expect(all).toContain('id="news"');
    expect(all).toContain('Third-wave coffee');
    const html = await draw({ hide: ['score', 'news', 'about', 'photos', 'rewards', 'hours'] });
    expect(html).not.toContain('class="score"');
    expect(html).not.toContain('aggregateRating');
    expect(html).not.toContain('id="news"');
    expect(html).not.toContain('Third-wave coffee');
    expect(html).not.toContain('https://img/1.jpg');
    expect(html).not.toContain('Earn rewards here');
    expect(html).toContain('img/cover.jpg'); // the cover always stays
    expect(html).toContain('order-page.js'); // the menu was not hidden
  });

  test('hiding the menu takes ordering with it', async () => {
    const html = await draw({ hide: ['menu'] });
    expect(html).not.toContain('Latte');
    expect(html).not.toContain('order-page.js');
    expect(html).not.toContain('OrderAction');
    expect(html).not.toContain('id="menu-data"');
  });

  test('one block can come first', async () => {
    const usual = await draw({});
    expect(usual.indexOf('id="news"')).toBeLessThan(usual.indexOf('id="menu-top"'));
    const html = await draw({ first: 'menu' });
    expect(html.indexOf('id="menu-top"')).toBeLessThan(html.indexOf('id="news"'));
    expect(html.indexOf('id="menu-top"')).toBeLessThan(html.indexOf('class="photos"'));
  });
});

test('a web guest joins by email, reads their spot with the token, is emailed when called, and can leave', async () => {
  await expect(waitlist.joinGuest({ venueId: 'v1', name: 'A', email: 'ana@example.com', partySize: 2 })).rejects.toThrow(/who the table is for/);
  await expect(waitlist.joinGuest({ venueId: 'v1', name: 'Ana', email: 'nope', partySize: 2 })).rejects.toThrow(/email/);
  // Only from the store's QR page (its presence token; 2026-12-04)
  await expect(waitlist.joinGuest({ venueId: 'v1', name: 'Ana Ruiz', email: 'ana@example.com', partySize: 2, now: NOW })).rejects.toMatchObject({ code: 'scan_required' });
  const presence = require('../waitlistPresence');
  await expect(waitlist.joinGuest({ venueId: 'v1', name: 'Ana Ruiz', email: 'ana@example.com', partySize: 2, presenceToken: presence.signWebToken('v2'), now: NOW })).rejects.toMatchObject({ code: 'scan_required' });
  const joined = await waitlist.joinGuest({ venueId: 'v1', name: 'Ana Ruiz', email: 'Ana@Example.com', partySize: 2, presenceToken: presence.signWebToken('v1'), now: NOW });
  expect(joined.entry).toMatchObject({ name: 'Ana Ruiz', partySize: 2, status: 'waiting', position: 1, estimateMinutes: 20 });
  expect(typeof joined.token).toBe('string');
  expect(mockPushes[0]).toMatchObject({ uid: 'owner', type: 'waitlist_joined' });

  // Already in line: the same spot again, but only with the store page's proof
  // (security review 2026-12-18: the entry's token used to come back to anyone who typed the email)
  await expect(waitlist.joinGuest({ venueId: 'v1', name: 'Ana Ruiz', email: 'ana@example.com', partySize: 4, now: NOW })).rejects.toMatchObject({ code: 'scan_required' });
  const again = await waitlist.joinGuest({ venueId: 'v1', name: 'Ana Ruiz', email: 'ana@example.com', partySize: 4, presenceToken: presence.signWebToken('v1'), now: NOW });
  expect(again.alreadyInLine).toBe(true);
  expect(again.entry.entryId).toBe(joined.entry.entryId);

  const status = await waitlist.guestStatus(joined.entry.entryId, joined.token);
  expect(status.position).toBe(1);
  await expect(waitlist.guestStatus(joined.entry.entryId, 'bad')).rejects.toThrow(/not valid/);

  await waitlist.act({ venueId: 'v1', venueName: "Sal's Coffee", waitlist: VENUE.waitlist }, joined.entry.entryId, 'notify', { now: NOW });
  await new Promise((r) => setTimeout(r, 0));
  expect(mockMails).toHaveLength(1);
  expect(mockMails[0]).toMatchObject({ to: 'ana@example.com', subject: "Your table is ready at Sal's Coffee" });
  expect((await waitlist.guestStatus(joined.entry.entryId, joined.token)).status).toBe('notified');

  expect(await waitlist.leaveGuest(joined.entry.entryId, joined.token)).toEqual({ left: true, status: 'left' });
  expect(await waitlist.count('v1')).toBe(0);
});
