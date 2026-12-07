// backend/services/beer/ownerTapListService.js
//
// Brew Journal, step 6: a store keeps its own "on tap now" list from Manage
// Store. The first owner edit flips tapLists.source to 'owner', after which the
// Friday Tapi sync leaves the venue alone (services/beer/tapListSync.js).
//
// Rules:
//  - Beers resolve to the shared catalog by beerKeys.beerIdFor(brewery, name).
//    A beer the catalog doesn't know is created (source 'owner'); an existing
//    catalog doc is never overwritten from here.
//  - A beer with no brewery is the store's own ("House Lager" at two bars is
//    two beers), so the store's name stands in for the brewery.
//  - Removing a beer flips its tap item to onTap=false; nothing is deleted
//    (never prune user data).
//  - Beer content is alcohol-related: nothing here writes to the home
//    Activity feed.

const { getFirestore } = require('../../config/firebase');
const { COLLECTIONS } = require('../../models/FirestoreModels');
const { buildSearchTokens } = require('../../utils/searchTokens');
const { ServiceError } = require('../../utils/serviceError');
const { beerIdFor, dedupeKey } = require('./beerKeys');
const catalog = require('./beerCatalogService');

// Charlotte Beer Garden pours ~420; leave room for the biggest beer halls
const MAX_ITEMS = 600;
const NAME_MAX = 80;
const BREWERY_MAX = 80;
const STYLE_MAX = 60;
const MENU_MAX = 40;
const POUR_LABEL_MAX = 24;
const MAX_POURS = 6;
const BEER_ID = /^[a-f0-9]{20}$/;

const itemIdFor = (globalPlaceId, beerId) => `${globalPlaceId}_${beerId}`;

/** Trimmed single-line text, null when blank; refuses text over `max`. Pure. */
function cleanText(value, max, field) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' && typeof value !== 'number') throw new ServiceError(400, 'bad_input', `Check the ${field}.`);
  const text = String(value).replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (text.length > max) throw new ServiceError(400, 'too_long', `Keep the ${field} under ${max} characters.`);
  return text;
}

/** A number in [min, max], null when blank. Pure. */
function cleanNumber(value, min, max, field) {
  if (value === undefined || value === null || value === '') return null;
  const n = typeof value === 'number' ? value : parseFloat(String(value).replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(n) || n < min || n > max) throw new ServiceError(400, 'bad_number', `${field} should be between ${min} and ${max}.`);
  return Math.round(n * 100) / 100;
}

/** Pour sizes and prices as the tap list stores them. Pure. */
function cleanPours(pours) {
  if (pours === undefined || pours === null) return [];
  if (!Array.isArray(pours)) throw new ServiceError(400, 'bad_pours', 'Check the pour sizes.');
  if (pours.length > MAX_POURS) throw new ServiceError(400, 'too_many_pours', `Up to ${MAX_POURS} pour sizes.`);
  return pours
    .map(p => {
      if (!p || typeof p !== 'object') throw new ServiceError(400, 'bad_pours', 'Check the pour sizes.');
      return {
        label: cleanText(p.label, POUR_LABEL_MAX, 'pour name'),
        oz: cleanNumber(p.oz, 0, 200, 'Ounces'),
        price: cleanNumber(p.price, 0, 1000, 'Price'),
        calories: cleanNumber(p.calories, 0, 5000, 'Calories')
      };
    })
    .filter(p => p.label || p.oz || p.price != null);
}

/**
 * The beer an owner typed, checked: { name, brewery, style, abv, ibu }.
 * `storeName` stands in for a blank brewery. Pure.
 */
function typedBeer(body, storeName) {
  const name = cleanText(body.name, NAME_MAX, 'beer name');
  if (!name) throw new ServiceError(400, 'name_required', 'Add the beer’s name.');
  const brewery = cleanText(body.brewery, BREWERY_MAX, 'brewery') || cleanText(storeName, BREWERY_MAX * 2, 'store name');
  if (!brewery) throw new ServiceError(400, 'brewery_required', 'Add the brewery.');
  return {
    name,
    brewery,
    style: cleanText(body.style, STYLE_MAX, 'style'),
    abv: cleanNumber(body.abv, 0, 70, 'ABV'),
    ibu: cleanNumber(body.ibu, 0, 300, 'IBU')
  };
}

/** A new catalog doc for a beer first added by a store. Pure. */
function catalogDocFromOwner(beer, now) {
  return {
    name: beer.name,
    brewery: beer.brewery,
    breweryCity: null,
    style: beer.style,
    category: null,
    abv: beer.abv,
    ibu: beer.ibu,
    description: null,
    descriptionSource: null,
    // No brewery text: the tasting-note writer gives it one (same rule as Tapi beers)
    needsTastingNote: true,
    dedupeKey: dedupeKey(beer.brewery, beer.name),
    searchTokens: buildSearchTokens(beer.name, beer.brewery, beer.style),
    source: 'owner',
    tapiIds: [],
    upcs: [],
    ratingsCount: 0,
    createdAt: now,
    updatedAt: now
  };
}

const sortTaps = (taps) => taps.sort((a, b) =>
  String(b.firstSeenAt || '').localeCompare(String(a.firstSeenAt || '')) || String(a.name).localeCompare(String(b.name)));

/** The venue's on-tap items, read fresh (owners always see what's stored). */
async function onTapItems(db, globalPlaceId) {
  const snap = await db.collection(COLLECTIONS.TAP_LIST_ITEMS)
    .where('globalPlaceId', '==', globalPlaceId)
    .where('onTap', '==', true)
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

const listView = (items, list) => {
  const taps = sortTaps(items.map(catalog.tapRow));
  return { source: list.source || null, taps, onTapCount: taps.length, changedAt: list.changedAt || null };
};

/** Marks the list as the owner's and records the new count. */
async function touchList(db, globalPlaceId, onTapCount, now) {
  const list = { globalPlaceId, source: 'owner', onTapCount, changedAt: now, ownerChangedAt: now };
  await db.collection(COLLECTIONS.TAP_LISTS).doc(globalPlaceId).set(list, { merge: true });
  catalog.forgetTaps(globalPlaceId);
  return list;
}

const requirePlace = (globalPlaceId) => {
  if (!globalPlaceId || typeof globalPlaceId !== 'string') {
    throw new ServiceError(409, 'no_place', 'Link this store to its place first.');
  }
};

/** GET: everything on tap now. */
async function listFor(globalPlaceId, { db = getFirestore() } = {}) {
  requirePlace(globalPlaceId);
  const [listSnap, items] = await Promise.all([
    db.collection(COLLECTIONS.TAP_LISTS).doc(globalPlaceId).get(),
    onTapItems(db, globalPlaceId)
  ]);
  return listView(items, listSnap.exists ? listSnap.data() : {});
}

/**
 * POST: put a beer on tap. body = { beerId } for a catalog beer, or
 * { name, brewery, style, abv, ibu } typed; plus optional menu and pours.
 */
async function addItem(globalPlaceId, body = {}, { db = getFirestore(), now = new Date().toISOString(), storeName = null } = {}) {
  requirePlace(globalPlaceId);
  const menu = cleanText(body.menu, MENU_MAX, 'menu name');
  const pours = cleanPours(body.pours);

  // Resolve the catalog beer
  let beerId;
  let beer;
  if (body.beerId) {
    if (!BEER_ID.test(String(body.beerId))) throw new ServiceError(400, 'bad_beer', 'That beer link looks wrong.');
    beerId = String(body.beerId);
    const snap = await db.collection(COLLECTIONS.BEERS).doc(beerId).get();
    if (!snap.exists) throw new ServiceError(404, 'beer_not_found', 'We couldn’t find that beer.');
    beer = snap.data();
  } else {
    const typed = typedBeer(body, storeName);
    beerId = beerIdFor(typed.brewery, typed.name);
    const ref = db.collection(COLLECTIONS.BEERS).doc(beerId);
    const snap = await ref.get();
    if (snap.exists) {
      // Same beer someone already added: the catalog keeps its values, the
      // store's typed style/ABV fill only what it lacks on this tap item.
      const d = snap.data();
      beer = { ...d, style: d.style || typed.style, abv: d.abv ?? typed.abv, ibu: d.ibu ?? typed.ibu };
    } else {
      const doc = catalogDocFromOwner(typed, now);
      try {
        await ref.create(doc);
      } catch (error) {
        // Created a moment ago by someone else: theirs stands
        if (error.code !== 6 && error.code !== 'already-exists') throw error;
      }
      beer = doc;
    }
  }

  const items = await onTapItems(db, globalPlaceId);
  const itemId = itemIdFor(globalPlaceId, beerId);
  const alreadyOn = items.find(i => i.id === itemId);
  if (!alreadyOn && items.length >= MAX_ITEMS) {
    throw new ServiceError(409, 'too_many_taps', `A tap list holds up to ${MAX_ITEMS} beers. Take one off first.`);
  }

  const itemRef = db.collection(COLLECTIONS.TAP_LIST_ITEMS).doc(itemId);
  const prior = alreadyOn || (await itemRef.get().then(s => (s.exists ? s.data() : null)));
  const item = {
    globalPlaceId,
    beerId,
    name: beer.name,
    brewery: beer.brewery || null,
    breweryCity: beer.breweryCity || null,
    style: beer.style || null,
    category: beer.category || null,
    abv: beer.abv ?? null,
    ibu: beer.ibu ?? null,
    menu: body.menu !== undefined ? menu : (prior && prior.menu) || null,
    pours: body.pours !== undefined ? pours : (prior && prior.pours) || [],
    onTap: true,
    // Back on tap keeps when it first arrived
    firstSeenAt: (prior && prior.firstSeenAt) || now,
    lastOnTapAt: now,
    updatedAt: now,
    addedBy: 'owner'
  };
  await itemRef.set(item, { merge: true });

  const next = [...items.filter(i => i.id !== itemId), { id: itemId, ...(prior || {}), ...item }];
  const list = await touchList(db, globalPlaceId, next.length, now);
  return { ...listView(next, list), tap: catalog.tapRow(item) };
}

/** PATCH: change a beer's menu or pours. */
async function updateItem(globalPlaceId, beerId, body = {}, { db = getFirestore(), now = new Date().toISOString() } = {}) {
  requirePlace(globalPlaceId);
  if (!BEER_ID.test(String(beerId || ''))) throw new ServiceError(400, 'bad_beer', 'That beer link looks wrong.');
  const patch = { updatedAt: now };
  if (body.menu !== undefined) patch.menu = cleanText(body.menu, MENU_MAX, 'menu name');
  if (body.pours !== undefined) patch.pours = cleanPours(body.pours);
  const items = await onTapItems(db, globalPlaceId);
  const itemId = itemIdFor(globalPlaceId, beerId);
  const current = items.find(i => i.id === itemId);
  if (!current) throw new ServiceError(404, 'tap_not_found', 'That beer isn’t on tap here.');
  await db.collection(COLLECTIONS.TAP_LIST_ITEMS).doc(itemId).set(patch, { merge: true });
  const next = items.map(i => (i.id === itemId ? { ...i, ...patch } : i));
  const list = await touchList(db, globalPlaceId, next.length, now);
  return { ...listView(next, list), tap: catalog.tapRow({ ...current, ...patch }) };
}

/** DELETE: take a beer off tap (the item and the catalog beer stay). */
async function removeItem(globalPlaceId, beerId, { db = getFirestore(), now = new Date().toISOString() } = {}) {
  requirePlace(globalPlaceId);
  if (!BEER_ID.test(String(beerId || ''))) throw new ServiceError(400, 'bad_beer', 'That beer link looks wrong.');
  const items = await onTapItems(db, globalPlaceId);
  const itemId = itemIdFor(globalPlaceId, beerId);
  if (!items.some(i => i.id === itemId)) throw new ServiceError(404, 'tap_not_found', 'That beer isn’t on tap here.');
  await db.collection(COLLECTIONS.TAP_LIST_ITEMS).doc(itemId).set({ onTap: false, offTapAt: now, updatedAt: now }, { merge: true });
  const next = items.filter(i => i.id !== itemId);
  const list = await touchList(db, globalPlaceId, next.length, now);
  return listView(next, list);
}

module.exports = {
  listFor,
  addItem,
  updateItem,
  removeItem,
  // pure, for tests
  typedBeer,
  cleanPours,
  catalogDocFromOwner,
  MAX_ITEMS
};
