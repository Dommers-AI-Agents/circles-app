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

test('ordering off: "Online ordering · coming soon" and a coming-soon card; on: "Order online"', () => {
  const off = pages.renderOrderPage(page(), { canonicalUrl: 'https://finders-coffee.favcircles.com' });
  expect(off).toContain('Online ordering · coming soon');
  expect(off).toContain('Online ordering is coming soon');
  expect(off).toContain('Open now · until 4 PM');
  expect(off).toContain('class="hero"');
  const on = pages.renderOrderPage(page({ ordering: { enabled: true, leadMinutes: 15 }, menu: { sections: [{ id: 's1', name: 'Coffee', items: [{ id: 'i1', name: 'Latte', price: '5' }] }] } }),
    { canonicalUrl: 'https://x' });
  expect(on).toContain('>Order online</a>');
  expect(on).not.toContain('coming soon');
});

test('STORE_SITE_CLASSIC=1 brings back the classic look', () => {
  process.env.STORE_SITE_CLASSIC = '1';
  try {
    const html = pages.renderOrderPage(page(), { canonicalUrl: 'https://x' });
    expect(html).not.toContain('class="hero"');
    expect(html).toContain('class="cover"');
  } finally { delete process.env.STORE_SITE_CLASSIC; }
});
