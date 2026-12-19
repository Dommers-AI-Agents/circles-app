// "Search anything in the box" (Wes, 2026-12-19): name, nickname, what the
// place is, then close spellings, all from our own catalog.
const geofire = require('geofire-common');
const { FakeFirestore } = require('../../../__fixtures__/fakeFirestore');
const { buildVenueSearchTokens } = require('../../../utils/searchTokens');
const { kindTokens, kindWords } = require('../venueKinds');
const placeAliases = require('../placeAliases');
const { closeTo, nameMatchesLoosely } = require('../fuzzyWords');
const { patchFor } = require('../searchIndexRefresh');
const { searchGlobalPlacesForText } = require('../../globalPlaceSearch');

const CLT = { lat: 35.2271, lng: -80.8431 };
const venue = (name, dLat, extra = {}) => {
  const v = {
    name, location: { type: 'Point', coordinates: [CLT.lng, CLT.lat + dLat] },
    geohash: geofire.geohashForLocation([CLT.lat + dLat, CLT.lng]), category: 'service', qualityScore: 1, ...extra
  };
  return { ...v, searchTokens: buildVenueSearchTokens(name, v.aliases), kindTokens: kindTokens(v) };
};
const seed = async (db, rows) => { for (const [id, d] of Object.entries(rows)) await db.collection('globalPlaces').doc(id).set(d); };
const search = (db, query) => searchGlobalPlacesForText({ query, lat: CLT.lat, lng: CLT.lng, radiusKm: 50, limit: 20, db });

describe('what a place is', () => {
  test('types become everyday words, with synonyms and no filler', () => {
    const words = kindWords({ googleTypes: ['post_office', 'point_of_interest', 'establishment'], applePoiCategory: 'MKPOICategoryPostOffice' });
    expect(words).toEqual(expect.arrayContaining(['post', 'office', 'mail', 'postal']));
    expect(words).not.toContain('establishment');
    expect(kindWords({ googleTypes: ['pharmacy'] })).toEqual(expect.arrayContaining(['drugstore', 'rx']));
    expect(kindTokens({ googleTypes: ['pharmacy'] })).toEqual(expect.arrayContaining(['pha', 'pharm', 'pharmacy']));
    // What Google says it serves: no venue has a "brunch" type (Wes, 2026-12-19)
    const diner = kindWords({ googleTypes: ['restaurant'], googleData: { serves: { brunch: true, beer: false } } });
    expect(diner).toContain('brunch');
    expect(diner).not.toContain('beer');
  });
});

describe('nicknames', () => {
  test('a well-known nickname stands for the real name; plain words do not', () => {
    expect(placeAliases.expand('BofA')).toBe('bank of america');
    expect(placeAliases.expand('Chick-fil-A')).toBe(null); // already the name
    expect(placeAliases.expand('chikfila')).toBe('chick fil a');
    expect(placeAliases.expand('they')).toBe(null);
    expect(placeAliases.expand('pizza')).toBe(null);
  });
  test("a store owner's nicknames are cleaned and indexed with the name", () => {
    expect(placeAliases.cleanVenueAliases([' The Robot ', 'the robot', 'x', 'WR Coffee'])).toEqual(['The Robot', 'WR Coffee']);
    expect(buildVenueSearchTokens('Wooden Robot Coffee Bar', ['The Robot'])).toEqual(expect.arrayContaining(['robot', 'the']));
  });
});

describe('close spellings', () => {
  test('one typo for 4+ letters, two for 8+, none for short words', () => {
    expect(closeTo('starbuks', 'starbucks')).toBe(true);
    expect(closeTo('chipolte', 'chipotle')).toBe(true);
    expect(closeTo('piza', 'pizza')).toBe(true);
    expect(closeTo('bar', 'car')).toBe(false);
    expect(nameMatchesLoosely(['harris', 'teter'], ['harris', 'teeter'])).toBe(true);
    expect(nameMatchesLoosely(['starbuks'], ['dunkin'])).toBe(false);
  });
});

describe('index refresh', () => {
  test('adds missing tokens and fixes what-it-is words; leaves a current venue alone', () => {
    const fresh = venue('United States Postal Service', 0, { googleTypes: ['post_office'] });
    expect(patchFor(fresh)).toEqual({});
    const stale = { ...fresh, searchTokens: ['united'], kindTokens: [] };
    const patch = patchFor(stale);
    expect(patch.searchTokens).toEqual(expect.arrayContaining(['usps', 'postal', 'united']));
    expect(patch.kindTokens).toEqual(expect.arrayContaining(['mail']));
  });
});

describe('ranked search', () => {
  let db;
  beforeEach(() => { db = new FakeFirestore({ namespaced: true }); });

  test('a place named for the query comes before one that only is one', async () => {
    await seed(db, {
      named: venue('Pharmacy Bar & Grill', 0.05, { category: 'bar', googleTypes: ['bar'] }),
      cvs: venue('CVS', 0.01, { googleTypes: ['pharmacy', 'store'] }),
      far: venue('Walgreens', 3, { googleTypes: ['pharmacy'] })
    });
    const out = await search(db, 'pharmacy');
    expect(out.map((p) => [p.id, p.matchKind])).toEqual([['named', 'name'], ['cvs', 'kind']]);
  });

  test('"usps", "post office" and "mail" all find the post office', async () => {
    await seed(db, { po: venue('United States Postal Service', 0.01, { googleTypes: ['post_office'] }) });
    for (const q of ['usps', 'post office', 'mail']) expect((await search(db, q)).map((p) => p.id)).toEqual(['po']);
  });

  test('a nickname finds the real name', async () => {
    await seed(db, { boa: venue('Bank of America', 0.01, { category: 'finance', googleTypes: ['bank'] }) });
    const out = await search(db, 'bofa');
    expect(out.map((p) => [p.id, p.matchKind])).toEqual([['boa', 'alias']]);
  });

  test('a typo still finds it, after the exact matches', async () => {
    await seed(db, { sb: venue('Starbucks', 0.01, { category: 'cafe' }), other: venue('Starlight Diner', 0.02, { category: 'restaurant' }) });
    const out = await search(db, 'starbuks');
    expect(out.map((p) => [p.id, p.matchKind])).toEqual([['sb', 'typo']]);
  });

  test('no typo pass when the exact matches are plenty', async () => {
    const rows = {};
    for (let i = 0; i < 6; i++) rows[`p${i}`] = venue(`Pizza Place ${i}`, i * 0.001, { category: 'restaurant' });
    rows.typo = venue('Pizzeria Uno', 0.0005, { category: 'restaurant' });
    await seed(db, rows);
    const out = await search(db, 'pizza');
    expect(out.every((p) => p.matchKind === 'name')).toBe(true);
  });

  test('a whole word in the name, then what it is, then names that only start with it', async () => {
    await seed(db, {
      prefix: venue('Pisco Gastrolounge', 0.001, { category: 'restaurant', googleTypes: ['restaurant'] }),
      station: venue('Circle K - Gas Station', 0.05, { googleTypes: ['gas_station'] }),
      chevron: venue('Chevron', 0.02, { googleTypes: ['gas_station'] })
    });
    const out = await search(db, 'gas');
    expect(out.map((p) => [p.id, p.matchKind])).toEqual([['station', 'name'], ['chevron', 'kind'], ['prefix', 'name']]);
  });
});
