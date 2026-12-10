jest.mock('../../config/firebase', () => ({ getFirestore: () => ({}) }));
const { factIntro, aboutFor, streetOf } = require('../storeAbout');
const imp = require('../storeAboutImport');

const finders = {
  name: "Finders' Coffee", category: 'cafe', address: '1500 Central Ave, Charlotte, NC 28205, USA',
  googleData: { rating: 4.9, userRatingsTotal: 20, dineIn: true, takeout: true, website: 'https://www.finderscoffee.com/' }
};

describe('the written intro (facts only)', () => {
  test('kind, street and city, how to eat there, the rating', () => {
    expect(factIntro(finders)).toBe("Finders' Coffee is a café on Central Ave in Charlotte, NC. You can dine in or take it to go. It's rated 4.9 stars on Google from 20 reviews.");
  });
  test('says less when it knows less, nothing when it knows nothing', () => {
    expect(factIntro({ name: 'X', category: 'other', address: 'Charlotte, NC 28203, USA' })).toBeNull();
    expect(factIntro({ name: 'Y', category: 'bar', address: 'Plaza Midwood, Charlotte, NC 28205' })).toBe('Y is a bar in Charlotte, NC.');
    expect(factIntro({ name: 'Z', category: 'bakery', address: '12 Main St Suite 4, Davidson, NC', googleData: { rating: 3.6, userRatingsTotal: 90 } }))
      .toBe('Z is a bakery on Main St in Davidson, NC.');
    expect(streetOf('PO Box 4, Charlotte')).toBeNull();
    // No invented praise: a kind we can't name just says where it is
    expect(factIntro({ name: 'Hawk & Fade Barbershop', category: 'service', address: '2000 S Tryon St, Charlotte, NC 28203' }))
      .toBe('Hawk & Fade Barbershop is on S Tryon St in Charlotte, NC.');
    expect(factIntro({ name: 'Target', category: 'retail', address: '900 Metropolitan Ave, Charlotte, NC 28204' })).toBe('Target is a store on Metropolitan Ave in Charlotte, NC.');
  });
});

describe('which About shows', () => {
  test('the owner first, then the store\'s own story, then the intro', () => {
    const venue = { venueName: "Finders' Coffee", category: 'cafe', siteAbout: { text: 'We roast in small batches.', sourceUrl: 'https://www.finderscoffee.com/our-story' } };
    expect(aboutFor({ ownerText: 'Owner words.', venue, place: finders })).toEqual({ text: 'Owner words.', source: 'owner', from: null });
    expect(aboutFor({ ownerText: null, venue, place: finders })).toEqual({ text: 'We roast in small batches.', source: 'website', from: 'finderscoffee.com' });
    expect(aboutFor({ ownerText: null, venue: { category: 'cafe' }, place: finders }).source).toBe('written');
  });
  test('STORE_ABOUT_FILL=0 shows only the owner\'s', () => {
    process.env.STORE_ABOUT_FILL = '0';
    try { expect(aboutFor({ ownerText: null, venue: { category: 'cafe' }, place: finders }).text).toBeNull(); } finally { delete process.env.STORE_ABOUT_FILL; }
  });
});

describe('the story import', () => {
  test('only the store\'s own website', () => {
    expect(imp.ownSiteOf(finders)).toBe('https://www.finderscoffee.com/');
    expect(imp.ownSiteOf({ googleData: { website: 'https://www.instagram.com/finders' } })).toBeNull();
    expect(imp.ownSiteOf({ googleData: { website: 'https://finderscoffee.square.site/' } })).toBeNull();
    expect(imp.ownSiteOf({ googleData: { website: 'http://linktr.ee/x' } })).toBeNull();
  });
  test('about pages on the same site, our story first', () => {
    const links = [
      { url: 'https://www.finderscoffee.com/menu', text: 'Menu' },
      { url: 'https://www.finderscoffee.com/about', text: 'About' },
      { url: 'https://www.finderscoffee.com/our-story#top', text: 'Our Story' },
      { url: 'https://other.com/about', text: 'About' }
    ];
    expect(imp.aboutLinks(links, 'https://www.finderscoffee.com/').map((l) => l.url))
      .toEqual(['https://www.finderscoffee.com/our-story', 'https://www.finderscoffee.com/about']);
  });
  test('keeps only passages found word for word on the pages', () => {
    const source = 'Home\nFinders Coffee started in a garage in 2019 with one\nsecondhand roaster.\nWe’re a neighborhood café on Central Ave.';
    expect(imp.keepOwnWords([
      'Finders Coffee started in a garage in 2019 with one secondhand roaster.',
      "We're a neighborhood café on Central Ave.",
      'Award-winning espresso loved across the Carolinas.'
    ], source)).toBe("Finders Coffee started in a garage in 2019 with one secondhand roaster. We're a neighborhood café on Central Ave.");
    expect(imp.keepOwnWords(['Invented words that are not on the page at all.'], source)).toBeNull();
  });
  test('reads the home and about pages and stores the kept words with their page', async () => {
    const pages = {
      'https://www.finderscoffee.com/': '<a href="/our-story">Our Story</a><p>Coffee, pastries and good company.</p>',
      'https://www.finderscoffee.com/our-story': '<h1>Our Story</h1><p>Finders started as a pop-up cart in 2018 and found a home on Central Ave.</p>'
    };
    const fetch = async (url) => ({ url, contentType: 'text/html', body: Buffer.from(pages[url] || '') });
    const pick = async () => ({ excerpts: ['Finders started as a pop-up cart in 2018 and found a home on Central Ave.'], model: 'm', cents: 0.1 });
    const got = await imp.importAbout({ venue: {}, place: finders }, { fetch, pick, now: new Date('2026-12-10T12:00:00Z') });
    expect(got).toMatchObject({ text: 'Finders started as a pop-up cart in 2018 and found a home on Central Ave.', sourceUrl: 'https://www.finderscoffee.com/our-story' });
    const nothing = await imp.importAbout({ venue: {}, place: finders }, { fetch, pick: async () => ({ excerpts: [] }), now: new Date('2026-12-10T12:00:00Z') });
    expect(nothing).toMatchObject({ text: null, reason: 'nothing_about' });
  });
  test('who needs a look: no owner About, not found already, not checked in 60 days', () => {
    const now = new Date('2026-12-10T00:00:00Z');
    expect(imp.needsImport({}, finders, null, now)).toBe(true);
    expect(imp.needsImport({}, finders, 'Owner words', now)).toBe(false);
    expect(imp.needsImport({ siteAbout: { text: 'x' } }, finders, null, now)).toBe(false);
    expect(imp.needsImport({ siteAbout: { text: null, checkedAt: '2026-11-20T00:00:00Z' } }, finders, null, now)).toBe(false);
    expect(imp.needsImport({ siteAbout: { text: null, checkedAt: '2026-09-01T00:00:00Z' } }, finders, null, now)).toBe(true);
  });
});

test('sign-up lines and scraps are never an About (2026-12-10: Catawba River Outfitters)', () => {
  const source = 'Be the first to know when we launch.\nSign up for our newsletter and get 10% off your first order today.\nOpen daily.';
  expect(imp.keepOwnWords(['Be the first to know when we launch.', 'Sign up for our newsletter and get 10% off your first order today.'], source)).toBeNull();
  expect(imp.keepOwnWords(['Open daily and happy to see you.'], 'Open daily and happy to see you.')).toBeNull();
});

test('an address is not an About (2026-12-10: Target)', () => {
  const line = 'Target Charlotte Midtown 900 Metropolitan Ave Charlotte, NC 28204-3262.';
  expect(imp.keepOwnWords([line], line)).toBeNull();
});
