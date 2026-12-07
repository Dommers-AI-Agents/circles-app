// Brew Journal catalog reads: token search, the tap-list memory cache, and
// the beer page (brewery text and our tasting note kept apart).
const { buildSearchTokens } = require('../../utils/searchTokens');
const catalog = require('../beer/beerCatalogService');

function fakeDb({ beers = {}, lists = {}, items = [] }) {
  const reads = { items: 0 };
  const docSnap = (id, data) => ({ id, exists: !!data, data: () => data });
  const query = (rows, filters = []) => ({
    where: (f, op, v) => query(rows, [...filters, [f, op, v]]),
    limit: () => query(rows, filters),
    get: async () => {
      const docs = rows.filter(([, d]) => filters.every(([f, op, v]) => (op === 'array-contains' ? (d[f] || []).includes(v) : d[f] === v)))
        .map(([id, d]) => ({ id, data: () => d }));
      return { docs };
    }
  });
  return {
    reads,
    collection: (name) => {
      if (name === 'beers') return { doc: (id) => ({ get: async () => docSnap(id, beers[id]) }), ...query(Object.entries(beers)) };
      if (name === 'tapLists') return { doc: (id) => ({ get: async () => docSnap(id, lists[id]) }) };
      if (name === 'tapListItems') {
        const q = query(items.map((d, i) => [`i${i}`, d]));
        return { where: (...a) => { reads.items++; return q.where(...a); } };
      }
      throw new Error(name);
    }
  };
}

const beerDoc = (name, brewery, over = {}) => ({ name, brewery, searchTokens: buildSearchTokens(name, brewery), ratingsCount: 0, ...over });
const ID = 'a'.repeat(20);

test('search needs every word and anchors on the longest', async () => {
  const db = fakeDb({ beers: { b1: beerDoc('Hazy Little Thing', 'Sierra Nevada'), b2: beerDoc('Little Sumpin', 'Lagunitas'), b3: beerDoc('Hazy Jane', 'BrewDog', { ratingsCount: 4 }) } });
  expect((await catalog.search('little hazy', { db })).map(b => b.name)).toEqual(['Hazy Little Thing']);
  expect((await catalog.search('hazy', { db })).map(b => b.name)).toEqual(['Hazy Jane', 'Hazy Little Thing']);
  expect(await catalog.search('  ', { db })).toEqual([]);
});

test('a tap list is read once until it changes', async () => {
  catalog._tapCache.clear();
  const items = [{ globalPlaceId: 'gp', onTap: true, beerId: 'x', name: 'A', firstSeenAt: '2026-12-01' }, { globalPlaceId: 'gp', onTap: false, beerId: 'y', name: 'Gone' }];
  const lists = { gp: { changedAt: 't1' } };
  const db = fakeDb({ lists, items });
  expect((await catalog.tapsAt('gp', { db, now: 0 })).taps.map(t => t.name)).toEqual(['A']);
  await catalog.tapsAt('gp', { db, now: 1000 });
  expect(db.reads.items).toBe(1);
  lists.gp.changedAt = 't2';
  await catalog.tapsAt('gp', { db, now: 2000 });
  expect(db.reads.items).toBe(2);
});

test('the beer page keeps the brewery text and our note apart', async () => {
  const db = fakeDb({ beers: { [ID]: beerDoc('Gaelic Ale', 'Highland', { description: 'Malty.', tastingNote: 'Amber pour.' }) } });
  const { beer } = await catalog.beer(ID, { db });
  expect(beer).toMatchObject({ breweryDescription: 'Malty.', tastingNote: 'Amber pour.' });
  await expect(catalog.beer('nope', { db })).rejects.toMatchObject({ status: 400 });
  await expect(catalog.beer('b'.repeat(20), { db })).rejects.toMatchObject({ status: 404 });
});
