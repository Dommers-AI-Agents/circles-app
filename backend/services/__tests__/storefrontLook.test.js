// The storefront look of a store's website (Wes, 2026-12-10: "more impressive
// even with ordering turned off … Online ordering coming soon")
jest.mock('../../config/firebase', () => ({ getFirestore: () => ({}), getMessaging: () => ({}), FieldValue: {}, admin: { firestore: { FieldValue: {} } } }));
const { openState } = require('../../utils/hoursText');
const web = require('../orders/webOrderService');
const pages = require('../../views/orderPage');

const hours = [
  { day: 0, isClosed: true }, ...[1, 2, 3, 4, 5].map((day) => ({ day, open: '07:00', close: '16:00', isClosed: false })),
  { day: 6, open: '08:00', close: '17:00', isClosed: false }
];
// Charlotte in December: UTC-5
const at = (iso) => new Date(iso);

test('open now, closed with the next opening, and past-midnight closes', () => {
  expect(openState(hours, -300, at('2026-12-10T17:00:00Z'))).toEqual({ open: true, text: 'Open now · until 4 PM' });   // Thu noon
  expect(openState(hours, -300, at('2026-12-10T22:30:00Z'))).toEqual({ open: false, text: 'Closed · opens 7 AM tomorrow' }); // Thu 5:30 PM
  expect(openState(hours, -300, at('2026-12-10T11:00:00Z'))).toEqual({ open: false, text: 'Closed · opens 7 AM' });   // Thu 6 AM
  expect(openState(hours, -300, at('2026-12-13T15:00:00Z'))).toEqual({ open: false, text: 'Closed · opens 7 AM tomorrow' }); // Sunday
  const late = [{ day: 5, open: '18:00', close: '02:00' }];
  expect(openState(late, -300, at('2026-12-12T06:00:00Z')).text).toBe('Open now · until 2 AM'); // Sat 1 AM
  expect(openState(hours, undefined)).toBeNull();
  expect(openState([{ day: 1, hours: '11 AM–2 PM, 5–9 PM' }], -300)).toBeNull();
});

test('what kind of place and where; an About that is only contact details is dropped', () => {
  expect(web.kickerOf('cafe', '1617 S Tryon St, Charlotte, NC, 28203, United States')).toBe('Café · Charlotte, NC');
  expect(web.kickerOf('restaurant', '1540 S Church St, Charlotte, NC 28203, USA')).toBe('Restaurant · Charlotte, NC');
  expect(web.aboutText('Phone: +1 (980) 335-8283\nWebsite: http://finderscoffee.com')).toBeNull();
  expect(web.aboutText('Phone: 555\nSmall-batch coffee since 2024.')).toBe('Small-batch coffee since 2024.');
  expect(web.goodToKnowOf({ dineIn: true, takeout: null, delivery: true })).toEqual(['Dine-in', 'Delivery']);
});

const page = (extra = {}) => ({
  slug: 'finders-coffee', name: 'Finders’ Coffee', address: '1617 S Tryon St, Charlotte, NC', phone: '(980) 335-8283',
  coverPhotoUrl: 'https://img/cover.jpg', hours: null, offeringsLabel: 'Menu', ordering: null,
  menu: { sections: [] }, photos: [], announcements: [], actions: [], site: {}, kicker: 'Café · Charlotte, NC',
  openNow: { open: true, text: 'Open now · until 4 PM' }, goodToKnow: ['Dine-in'], ...extra
});

test('ordering off: no ordering words at all, Directions leads; on: "Order online"; save links open a new tab', () => {
  const off = pages.renderOrderPage(page(), { canonicalUrl: 'https://finders-coffee.favcircles.com' });
  expect(off).not.toMatch(/coming soon|Order online/i);
  expect(off).toContain('<a class="cta" href="https://maps.apple.com/');
  expect(off).toContain('Open now · until 4 PM');
  expect(off).toContain('class="hero"');
  expect(off).not.toContain('id="menu-top"');
  expect(off).toMatch(/target="_blank" rel="noopener">Save Finders’ Coffee<\/a>/);
  expect(off).toMatch(/class="get" href="[^"]+" target="_blank"/);
  const on = pages.renderOrderPage(page({ ordering: { enabled: true, leadMinutes: 15 }, menu: { sections: [{ id: 's1', name: 'Coffee', items: [{ id: 'i1', name: 'Latte', price: '5' }] }] } }),
    { canonicalUrl: 'https://x' });
  expect(on).toContain('>Order online</a>');
});

test('STORE_SITE_CLASSIC=1 brings back the classic look', () => {
  process.env.STORE_SITE_CLASSIC = '1';
  try {
    const html = pages.renderOrderPage(page(), { canonicalUrl: 'https://x' });
    expect(html).not.toContain('class="hero"');
    expect(html).toContain('class="cover"');
  } finally { delete process.env.STORE_SITE_CLASSIC; }
});

test('the scores are links: Google opens its reviews, FavCircles opens the store, both in a new tab (Wes, 2026-12-10)', () => {
  const html = pages.renderOrderPage(page({
    globalPlaceId: 'gp1',
    score: { average: 9.1, ratings: 12, recommend: 11, google: { rating: 4.7, total: 312, url: 'https://maps.google.com/?cid=42' } }
  }), { canonicalUrl: 'https://x' });
  expect(html).toContain('<a href="https://maps.google.com/?cid=42" target="_blank" rel="noopener"><b>4.7★</b>');
  expect(html).toMatch(/<a href="https:\/\/api\.favcircles\.com\/place\/gp1" target="_blank" rel="noopener"><b>9\.1/);
  // No link known: a plain card
  const plain = pages.renderOrderPage(page({ score: { average: null, ratings: 0, recommend: 0, google: { rating: 4.7, total: 3, url: null } } }), { canonicalUrl: 'https://x' });
  expect(plain).toContain('<div><b>4.7★</b>');
});

test('the Google rating carries a link to the store on Google', () => {
  const venue = {};
  expect(web.scoreOf(venue, { name: 'Finders', googleData: { rating: 4.8, userRatingsTotal: 99, mapsUrl: 'https://maps.google.com/?cid=1' } }).google.url).toBe('https://maps.google.com/?cid=1');
  expect(web.scoreOf(venue, { name: 'Finders', googlePlaceId: 'ChIJx', googleData: { rating: 4.8 } }).google.url)
    .toBe('https://www.google.com/maps/search/?api=1&query=Finders&query_place_id=ChIJx');
});
