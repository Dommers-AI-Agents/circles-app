// backend/services/beer/tapListSync.js
//
// Keeps a venue's "on tap now" list and the shared beer catalog in step with
// its public Tapi page. Built for the least work (Wes, 2026-12-07):
//   1. one GET of the page, parse, fingerprint;
//   2. same fingerprint as last time → stop (one read, one tiny write of checkedAt);
//   3. otherwise diff against the stored items and write only what changed.
// Beers are never deleted: a beer that leaves the taps keeps its catalog doc
// and its tap item flips to onTap=false with lastOnTapAt kept (never prune).

const { getFirestore } = require('../../config/firebase');
const { COLLECTIONS } = require('../../models/FirestoreModels');
const { buildSearchTokens } = require('../../utils/searchTokens');
const { parseTapList, fingerprint } = require('./tapiParser');
const { beerIdFor, dedupeKey } = require('./beerKeys');
const { descriptionIsWeak } = require('./descriptionQuality');

const TAPI_URL = (venue) => `https://www.tapimenus.com/${encodeURIComponent(venue)}`;
// A page with fewer taps than this is a broken/blank render, not an empty bar.
const MIN_TAPS = 5;

const itemIdFor = (globalPlaceId, beerId) => `${globalPlaceId}_${beerId}`;

/** The stored tap item for one parsed tap. */
function itemFromTap(tap, globalPlaceId) {
  const beerId = beerIdFor(tap.brewery, tap.name);
  return {
    id: itemIdFor(globalPlaceId, beerId),
    globalPlaceId,
    beerId,
    tapiId: tap.tapiId,
    name: tap.name,
    brewery: tap.brewery,
    breweryCity: tap.breweryCity,
    style: tap.style,
    category: tap.category,
    abv: tap.abv,
    ibu: tap.ibu,
    menu: tap.menu,
    isLocal: tap.isLocal,
    tapNumber: tap.tapNumber,
    pours: tap.pours,
    sourceUpdatedAt: tap.updatedAt
  };
}

const SIGNATURE_FIELDS = ['tapiId', 'name', 'brewery', 'breweryCity', 'style', 'category', 'abv', 'ibu', 'menu', 'isLocal', 'tapNumber', 'pours', 'sourceUpdatedAt'];
const signature = (item) => JSON.stringify(SIGNATURE_FIELDS.map(f => item[f] ?? null));

/**
 * Pure diff. `existing` = stored items (any onTap state); `taps` = parsed page.
 * Returns the items to write (new, changed, or back on tap) and the ids that
 * just left the taps.
 */
function planTapListUpdate(existing, taps, globalPlaceId) {
  const stored = new Map(existing.map(i => [i.id, i]));
  const incoming = new Map();
  for (const tap of taps) {
    const item = itemFromTap(tap, globalPlaceId);
    if (!incoming.has(item.id)) incoming.set(item.id, item);
  }
  const added = [];
  const changed = [];
  for (const item of incoming.values()) {
    const old = stored.get(item.id);
    if (!old) added.push(item);
    else if (!old.onTap || signature(old) !== signature(item)) changed.push(item);
  }
  const leftTap = existing.filter(i => i.onTap && !incoming.has(i.id)).map(i => i.id);
  return { added, changed, leftTap };
}

/** The catalog doc for a beer first seen on a tap list. */
function catalogDocFromTap(tap, now) {
  const weak = descriptionIsWeak(tap.description, tap);
  return {
    name: tap.name,
    brewery: tap.brewery,
    breweryCity: tap.breweryCity,
    style: tap.style,
    category: tap.category,
    abv: tap.abv,
    ibu: tap.ibu,
    description: tap.description,
    descriptionSource: tap.description ? 'brewery' : null,
    needsTastingNote: weak,
    dedupeKey: dedupeKey(tap.brewery, tap.name),
    searchTokens: buildSearchTokens(tap.name, tap.brewery, tap.style),
    source: 'tapi',
    tapiIds: [tap.tapiId],
    upcs: [],
    ratingsCount: 0,
    createdAt: now,
    updatedAt: now
  };
}

/**
 * Fill what the catalog doc is missing from a newer tap read. Never overwrites a
 * value someone already set (a rater's correction or an owner's edit wins).
 */
function catalogPatchFromTap(doc, tap, now) {
  const patch = {};
  for (const field of ['breweryCity', 'style', 'category', 'abv', 'ibu']) {
    if ((doc[field] == null || doc[field] === '') && tap[field] != null) patch[field] = tap[field];
  }
  if (!doc.description && tap.description) {
    patch.description = tap.description;
    patch.descriptionSource = 'brewery';
    patch.needsTastingNote = descriptionIsWeak(tap.description, tap);
  }
  if (!(doc.tapiIds || []).includes(tap.tapiId)) patch.tapiIds = [...(doc.tapiIds || []), tap.tapiId];
  if (Object.keys(patch).length) patch.updatedAt = now;
  return patch;
}

async function fetchPage(tapiVenueId, fetchImpl) {
  const res = await fetchImpl(TAPI_URL(tapiVenueId), {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FavCirclesTapList/1.0)', Accept: 'text/html' }
  });
  if (!res.ok) throw new Error(`Tapi ${tapiVenueId} answered ${res.status}`);
  return res.text();
}

/**
 * Sync one venue. `source` = a row of config/tapListSources.js.
 * Returns counts; with dryRun nothing is written.
 */
async function syncTapList(source, { fetchImpl = fetch, dryRun = false, force = false, db = getFirestore(), now = new Date().toISOString() } = {}) {
  const { tapiVenueId, globalPlaceId } = source;
  const listRef = db.collection(COLLECTIONS.TAP_LISTS).doc(globalPlaceId);
  const html = await fetchPage(tapiVenueId, fetchImpl);
  const taps = parseTapList(html);
  if (taps.length < MIN_TAPS) throw new Error(`Tapi ${tapiVenueId}: only ${taps.length} taps parsed — page format may have changed`);
  const print = fingerprint(taps);

  const listSnap = await listRef.get();
  const list = listSnap.exists ? listSnap.data() : {};
  if (list.source === 'owner') return { venue: tapiVenueId, skipped: 'owner manages this list', taps: taps.length };
  if (!force && list.fingerprint === print) {
    if (!dryRun) await listRef.set({ checkedAt: now }, { merge: true });
    return { venue: tapiVenueId, unchanged: true, taps: taps.length };
  }

  const itemsSnap = await db.collection(COLLECTIONS.TAP_LIST_ITEMS).where('globalPlaceId', '==', globalPlaceId).get();
  const existing = itemsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const plan = planTapListUpdate(existing, taps, globalPlaceId);
  const touched = [...plan.added, ...plan.changed];

  // Catalog: read only the beers we're about to touch.
  const tapsByBeer = new Map(taps.map(t => [beerIdFor(t.brewery, t.name), t]));
  const beerIds = [...new Set(touched.map(i => i.beerId))];
  const beerRefs = beerIds.map(id => db.collection(COLLECTIONS.BEERS).doc(id));
  const beerSnaps = beerRefs.length ? await db.getAll(...beerRefs) : [];
  const catalogWrites = [];
  beerSnaps.forEach((snap, i) => {
    const tap = tapsByBeer.get(beerIds[i]);
    if (!tap) return;
    if (!snap.exists) catalogWrites.push({ ref: beerRefs[i], data: catalogDocFromTap(tap, now), merge: false });
    else {
      const patch = catalogPatchFromTap(snap.data(), tap, now);
      if (Object.keys(patch).length) catalogWrites.push({ ref: beerRefs[i], data: patch, merge: true });
    }
  });

  // A beer poured on two floors is one beer on the list the widget shows.
  const beerCount = new Set(taps.map(t => beerIdFor(t.brewery, t.name))).size;
  const summary = {
    venue: tapiVenueId,
    taps: taps.length,
    beers: beerCount,
    added: plan.added.length,
    changed: plan.changed.length,
    leftTap: plan.leftTap.length,
    newBeers: catalogWrites.filter(w => !w.merge).length,
    beerPatches: catalogWrites.filter(w => w.merge).length,
    dryRun
  };
  if (dryRun) return summary;

  const writes = [
    ...catalogWrites,
    ...plan.added.map(item => ({
      ref: db.collection(COLLECTIONS.TAP_LIST_ITEMS).doc(item.id),
      data: { ...item, onTap: true, firstSeenAt: now, lastOnTapAt: now, updatedAt: now },
      merge: false
    })),
    ...plan.changed.map(item => ({
      ref: db.collection(COLLECTIONS.TAP_LIST_ITEMS).doc(item.id),
      data: { ...item, onTap: true, lastOnTapAt: now, updatedAt: now },
      merge: true
    })),
    ...plan.leftTap.map(id => ({
      ref: db.collection(COLLECTIONS.TAP_LIST_ITEMS).doc(id),
      data: { onTap: false, offTapAt: now, updatedAt: now },
      merge: true
    }))
  ];
  for (let i = 0; i < writes.length; i += 400) {
    const batch = db.batch();
    for (const w of writes.slice(i, i + 400)) {
      if (w.merge) batch.set(w.ref, w.data, { merge: true });
      else batch.set(w.ref, w.data);
    }
    await batch.commit();
  }
  await listRef.set({
    globalPlaceId,
    source: 'tapi',
    tapiVenueId,
    fingerprint: print,
    onTapCount: beerCount,
    checkedAt: now,
    changedAt: now
  }, { merge: true });
  return summary;
}

/** Every configured venue, one after another; one venue failing doesn't stop the rest. */
async function syncAllTapLists(options = {}) {
  const { TAP_LIST_SOURCES } = require('../../config/tapListSources');
  const results = [];
  for (const source of TAP_LIST_SOURCES) {
    try {
      results.push(await syncTapList(source, options));
    } catch (error) {
      results.push({ venue: source.tapiVenueId, error: error.message });
    }
  }
  const failed = results.filter(r => r.error);
  if (failed.length && failed.length === results.length) {
    throw new Error(`Every tap list failed: ${failed.map(f => `${f.venue}: ${f.error}`).join('; ')}`);
  }
  // New beers with thin brewery text get their one tasting note (no-op when none are due)
  const { writeMissingTastingNotes } = require('./tastingNoteWriter');
  const notes = await writeMissingTastingNotes({ dryRun: !!options.dryRun, db: options.db || getFirestore() });
  return { venues: results, tastingNotes: notes };
}

module.exports = { syncTapList, syncAllTapLists, planTapListUpdate, itemFromTap, catalogDocFromTap, catalogPatchFromTap, TAPI_URL };
