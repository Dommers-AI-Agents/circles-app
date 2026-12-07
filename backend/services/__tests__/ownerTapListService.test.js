// Brew Journal step 6: a store keeps its own tap list. Catalog beers resolve
// by beerIdFor and are never overwritten; removing flips onTap; the list
// becomes the owner's; the 600 cap; the venues list picks up owner lists.
const owner = require('../beer/ownerTapListService');
const catalog = require('../beer/beerCatalogService');
const { beerIdFor } = require('../beer/beerKeys');

function fakeDb(seed = {}) {
  const store = {}; // collection → Map(id → data)
  const col = (name) => (store[name] = store[name] || new Map());
  for (const [name, docs] of Object.entries(seed)) for (const [id, d] of Object.entries(docs)) col(name).set(id, { ...d });
  const snap = (name, id) => {
    const d = col(name).get(id);
    return { id, exists: !!d, data: () => (d ? { ...d } : undefined) };
  };
  const query = (name, filters = [], lim = Infinity) => ({
    where: (f, op, v) => query(name, [...filters, [f, op, v]], lim),
    limit: (n) => query(name, filters, n),
    get: async () => {
      const docs = [...col(name).entries()]
        .filter(([, d]) => filters.every(([f, op, v]) => (op === '>' ? d[f] > v : op === 'array-contains' ? (d[f] || []).includes(v) : d[f] === v)))
        .slice(0, lim)
        .map(([id]) => snap(name, id));
      return { docs };
    }
  });
  const db = {
    store,
    collection: (name) => ({
      ...query(name),
      doc: (id) => ({
        _name: name,
        id,
        get: async () => snap(name, id),
        set: async (data, opts) => { col(name).set(id, opts && opts.merge ? { ...(col(name).get(id) || {}), ...data } : { ...data }); },
        create: async (data) => {
          if (col(name).has(id)) { const e = new Error('exists'); e.code = 6; throw e; }
          col(name).set(id, { ...data });
        }
      })
    }),
    getAll: async (...refs) => refs.map(r => snap(r._name, r.id))
  };
  return db;
}

const GP = 'gpBar';
const NOW = '2026-12-07T12:00:00.000Z';

test('typing a new beer creates it in the catalog and puts it on tap', async () => {
  const db = fakeDb();
  const out = await owner.addItem(GP, { name: ' Hazy  Little Thing ', brewery: 'Sierra Nevada Brewing Co.', style: 'IPA', abv: '6.7', menu: 'Draft', pours: [{ label: 'Pint', oz: 16, price: 7 }] }, { db, now: NOW });
  const id = beerIdFor('Sierra Nevada', 'Hazy Little Thing');
  expect(out.tap).toMatchObject({ beerId: id, name: 'Hazy Little Thing', abv: 6.7, menu: 'Draft' });
  expect(out.tap.pours).toEqual([{ label: 'Pint', oz: 16, price: 7, calories: null }]);
  expect(out.onTapCount).toBe(1);
  const beer = db.store.beers.get(id);
  expect(beer).toMatchObject({ source: 'owner', needsTastingNote: true, tapiIds: [] });
  expect(beer.searchTokens).toContain('hazy');
  expect(db.store.tapListItems.get(`${GP}_${id}`)).toMatchObject({ onTap: true, firstSeenAt: NOW });
  expect(db.store.tapLists.get(GP)).toMatchObject({ source: 'owner', onTapCount: 1, changedAt: NOW });
});

test('an existing catalog beer is never overwritten', async () => {
  const id = beerIdFor('Sierra Nevada', 'Pale Ale');
  const db = fakeDb({ beers: { [id]: { name: 'Pale Ale', brewery: 'Sierra Nevada', style: 'American Pale Ale', abv: 5.6, source: 'tapi' } } });
  const out = await owner.addItem(GP, { name: 'pale ale', brewery: 'sierra nevada', style: 'Lager', abv: 9 }, { db, now: NOW });
  expect(db.store.beers.get(id)).toMatchObject({ style: 'American Pale Ale', abv: 5.6, source: 'tapi' });
  expect(out.tap).toMatchObject({ name: 'Pale Ale', style: 'American Pale Ale', abv: 5.6 });
  // By catalog id too
  const again = await owner.addItem(GP, { beerId: id, menu: 'Cans' }, { db, now: NOW });
  expect(again.onTapCount).toBe(1);
  expect(again.tap.menu).toBe('Cans');
  await expect(owner.addItem(GP, { beerId: 'f'.repeat(20) }, { db })).rejects.toMatchObject({ status: 404 });
  await expect(owner.addItem(GP, { beerId: 'nope' }, { db })).rejects.toMatchObject({ status: 400 });
});

test('a beer with no brewery is the store’s own', async () => {
  const db = fakeDb();
  const out = await owner.addItem(GP, { name: 'House Lager' }, { db, now: NOW, storeName: 'Joe’s Tavern' });
  expect(out.tap).toMatchObject({ beerId: beerIdFor('Joe’s Tavern', 'House Lager'), brewery: 'Joe’s Tavern' });
  await expect(owner.addItem(GP, { name: 'House Lager' }, { db })).rejects.toMatchObject({ code: 'brewery_required' });
});

test('inputs are checked', async () => {
  const db = fakeDb();
  await expect(owner.addItem(GP, { name: '', brewery: 'X' }, { db })).rejects.toMatchObject({ code: 'name_required' });
  await expect(owner.addItem(GP, { name: 'x'.repeat(81), brewery: 'X' }, { db })).rejects.toMatchObject({ code: 'too_long' });
  await expect(owner.addItem(GP, { name: 'A', brewery: 'X', abv: 71 }, { db })).rejects.toMatchObject({ code: 'bad_number' });
  await expect(owner.addItem(GP, { name: 'A', brewery: 'X', abv: -1 }, { db })).rejects.toMatchObject({ code: 'bad_number' });
  await expect(owner.addItem(GP, { name: 'A', brewery: 'X', pours: 'big' }, { db })).rejects.toMatchObject({ code: 'bad_pours' });
  await expect(owner.addItem(null, { name: 'A', brewery: 'X' }, { db })).rejects.toMatchObject({ status: 409 });
});

test('the list holds up to MAX_ITEMS (600) beers', async () => {
  const items = {};
  for (let i = 0; i < owner.MAX_ITEMS; i++) items[`${GP}_${i}`] = { globalPlaceId: GP, beerId: String(i), name: `B${i}`, onTap: true };
  const db = fakeDb({ tapListItems: items });
  await expect(owner.addItem(GP, { name: 'One More', brewery: 'X' }, { db })).rejects.toMatchObject({ code: 'too_many_taps' });
});

test('edit menu and pours; remove flips onTap and keeps the doc; back on tap keeps firstSeenAt', async () => {
  const db = fakeDb();
  const { tap } = await owner.addItem(GP, { name: 'Gaelic Ale', brewery: 'Highland' }, { db, now: NOW });
  const edited = await owner.updateItem(GP, tap.beerId, { menu: 'Rooftop', pours: [{ label: '10 oz', price: '5.50' }] }, { db, now: 'later' });
  expect(edited.tap).toMatchObject({ menu: 'Rooftop', pours: [{ label: '10 oz', oz: null, price: 5.5, calories: null }] });

  const removed = await owner.removeItem(GP, tap.beerId, { db, now: 'later2' });
  expect(removed).toMatchObject({ onTapCount: 0, source: 'owner' });
  expect(db.store.tapListItems.get(`${GP}_${tap.beerId}`)).toMatchObject({ onTap: false, offTapAt: 'later2' });
  expect(db.store.tapLists.get(GP).onTapCount).toBe(0);
  await expect(owner.removeItem(GP, tap.beerId, { db })).rejects.toMatchObject({ status: 404 });
  await expect(owner.updateItem(GP, tap.beerId, { menu: 'x' }, { db })).rejects.toMatchObject({ status: 404 });

  const back = await owner.addItem(GP, { beerId: tap.beerId }, { db, now: 'later3' });
  expect(back.tap).toMatchObject({ firstSeenAt: NOW, menu: 'Rooftop' });
});

test('an owner edit takes over a Tapi list and clears the read cache', async () => {
  const id = beerIdFor('A', 'One');
  const db = fakeDb({
    tapLists: { [GP]: { source: 'tapi', changedAt: 't1', onTapCount: 1 } },
    tapListItems: { [`${GP}_${id}`]: { globalPlaceId: GP, beerId: id, name: 'One', onTap: true, firstSeenAt: 'a' } }
  });
  catalog._tapCache.clear();
  await catalog.tapsAt(GP, { db, now: 0 });
  expect(catalog._tapCache.has(GP)).toBe(true);
  await owner.removeItem(GP, id, { db, now: NOW });
  expect(catalog._tapCache.has(GP)).toBe(false);
  expect(db.store.tapLists.get(GP)).toMatchObject({ source: 'owner', onTapCount: 0 });
  const read = await catalog.tapsAt(GP, { db, now: 1 });
  expect(read).toMatchObject({ taps: [], source: 'owner' });
});

test('the venues list includes stores keeping their own list, named from the place', async () => {
  const db = fakeDb({
    tapLists: {
      gpOwner: { source: 'owner', onTapCount: 3, changedAt: 'c' },
      gpEmpty: { source: 'owner', onTapCount: 0 },
      gpStray: { source: 'tapi', onTapCount: 2 }
    },
    globalPlaces: { gpOwner: { name: 'Joe’s Tavern' } }
  });
  const venues = await catalog.tapVenues({ db });
  expect(venues).toEqual([{ globalPlaceId: 'gpOwner', name: 'Joe’s Tavern', onTapCount: 3, changedAt: 'c' }]);
});
