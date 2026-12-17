// A clip's named city gets its position from our own venues there; a named
// place we have no venues in is "elsewhere" (Wes, 2026-12-17: India clips
// leading a Charlotte page).
const { cityKeyFor, locateCity, isElsewhere } = require('../reelCityLocator');
const { catalogEntry } = require('../reelCatalog');

const dbWith = (byKey) => {
  const calls = [];
  return {
    calls,
    collection: () => ({
      where: (field, op, key) => ({
        limit: () => ({
          get: async () => {
            calls.push(key);
            return { docs: (byKey[key] || []).map((data) => ({ data: () => data })) };
          }
        })
      })
    })
  };
};
const venue = (lat, lng, over = {}) => ({ location: { type: 'Point', coordinates: [lng, lat] }, ...over });

describe('cityKeyFor', () => {
  test.each([
    ['Tempe, AZ', 'tempe|AZ'], ['  Concord , nc ', 'concord|NC'],
    ['Delhi, India', null], ['Japan', null], ['Arizona', null], ['', null], [null, null]
  ])('%s → %s', (text, key) => expect(cityKeyFor(text)).toBe(key));
});

describe('locateCity', () => {
  test('the middle of our venues there, read once per run', async () => {
    const db = dbWith({ 'tempe|AZ': [venue(33.4, -111.9), venue(33.6, -112.1), venue(0, 0, { deletedAt: 'x' })] });
    const cache = new Map();
    const a = await locateCity(db, 'Tempe, AZ', cache);
    await locateCity(db, 'Tempe, AZ', cache);
    expect(a.lat).toBeCloseTo(33.5);
    expect(a.lng).toBeCloseTo(-112.0);
    expect(a.cityKey).toBe('tempe|AZ');
    expect(db.calls).toEqual(['tempe|AZ']);
  });

  test('no venues of ours there, or not a US city: no position', async () => {
    const db = dbWith({});
    expect(await locateCity(db, 'Provo, UT')).toBeNull();
    expect(await locateCity(db, 'Amritsar, India')).toBeNull();
    expect(db.calls).toEqual(['provo|UT']);
  });
});

describe('elsewhere', () => {
  test('names a place and has no position', () => {
    expect(isElsewhere({ aboutCity: 'Amritsar, India', location: null })).toBe(true);
    expect(isElsewhere({ aboutCity: 'Charlotte, NC', location: { lat: 35, lng: -80 } })).toBe(false);
    expect(isElsewhere({ aboutCity: null, location: null })).toBe(false);
  });

  test('the catalog carries the mark', () => {
    expect(catalogEntry('a', { title: 't', aboutCity: 'Delhi, India', location: null }).e).toBe(1);
    expect(catalogEntry('a', { title: 't', aboutCity: null, location: null }).e).toBeUndefined();
    expect(catalogEntry('a', { title: 't', aboutCity: 'Charlotte, NC', location: { lat: 35, lng: -80 } }).e).toBeUndefined();
  });
});
