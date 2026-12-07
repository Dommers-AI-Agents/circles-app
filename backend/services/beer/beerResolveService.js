// backend/services/beer/beerResolveService.js
//
// Turns what a person entered (typed, scanned barcode, read label) into ONE
// catalog beer, so everyone's ratings of "Hazy Little Thing" land together.
// Barcode order (Wes, 2026-12-07): our catalog first, then Open Food Facts
// (free, ODbL — the app shows its credit line), and only then the paid
// label read. Every hit is saved to the catalog so the next scan is free.

const { getFirestore } = require('../../config/firebase');
const { COLLECTIONS } = require('../../models/FirestoreModels');
const { FieldValue } = require('firebase-admin').firestore;
const { buildSearchTokens } = require('../../utils/searchTokens');
const { ServiceError } = require('../../utils/serviceError');
const { clean } = require('../../utils/text');
const { beerIdFor, dedupeKey } = require('./beerKeys');
const { beerView } = require('./beerCatalogService');

const OFF_URL = (upc) => `https://world.openfoodfacts.org/api/v2/product/${upc}.json?fields=product_name,brands,categories_tags,nutriments,quantity`;
const BEERISH = /(^|:)(beers?|ales?|lagers?|stouts?|porters?|ipas?|ciders?|hard-seltzers?|meads?|alcoholic-beverages|craft-beers?|wheat-beers?|pilsners?)$/;

/** 8–14 digits (UPC-A/E, EAN-8/13, GTIN-14); anything else is not a barcode. Pure. */
function normalizeUpc(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 14) return null;
  // UPC-A and EAN-13 of the same product: store the 13-digit form
  return digits.length === 12 ? `0${digits}` : digits;
}

/** A person's typed fields, cleaned. Pure. */
function cleanInput(input = {}) {
  const name = clean(input.name, 80);
  if (!name) throw new ServiceError(400, 'bad_beer', 'Give the beer a name.');
  const abv = Number(input.abv);
  const ibu = Number(input.ibu);
  return {
    name,
    brewery: clean(input.brewery, 80) || null,
    style: clean(input.style, 60) || null,
    abv: Number.isFinite(abv) && abv > 0 && abv < 70 ? Math.round(abv * 10) / 10 : null,
    ibu: Number.isFinite(ibu) && ibu > 0 && ibu < 300 ? Math.round(ibu) : null
  };
}

/** Open Food Facts product → our fields, or null when it isn't a beer/cider. Pure. */
function fromOpenFoodFacts(product) {
  if (!product || !product.product_name) return null;
  const tags = product.categories_tags || [];
  const alcohol = Number(product.nutriments && (product.nutriments.alcohol_value ?? product.nutriments.alcohol_100g ?? product.nutriments.alcohol));
  if (!tags.some(t => BEERISH.test(t)) && !(alcohol > 0.4)) return null;
  const brewery = clean(String(product.brands || '').split(',')[0], 80) || null;
  return {
    name: clean(product.product_name, 80),
    brewery,
    style: null,
    abv: alcohol > 0 && alcohol < 70 ? Math.round(alcohol * 10) / 10 : null,
    ibu: null
  };
}

/**
 * The catalog beer for these fields: the existing one (adding the barcode if
 * new) or a new doc. Never overwrites fields someone already set.
 */
async function resolve(input, { upc: rawUpc = null, source = 'user', db = getFirestore(), now = new Date().toISOString() } = {}) {
  const fields = cleanInput(input);
  const upc = normalizeUpc(rawUpc);
  const id = beerIdFor(fields.brewery, fields.name);
  const ref = db.collection(COLLECTIONS.BEERS).doc(id);
  const doc = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      const data = snap.data();
      const patch = {};
      for (const f of ['brewery', 'style', 'abv', 'ibu']) if (data[f] == null && fields[f] != null) patch[f] = fields[f];
      if (upc && !(data.upcs || []).includes(upc)) patch.upcs = FieldValue.arrayUnion(upc);
      if (Object.keys(patch).length) {
        patch.updatedAt = now;
        tx.set(ref, patch, { merge: true });
      }
      return { ...data, ...patch, upcs: upc ? [...new Set([...(data.upcs || []), upc])] : data.upcs };
    }
    const fresh = {
      ...fields,
      breweryCity: null,
      category: null,
      description: null,
      descriptionSource: null,
      // A beer people add gets its tasting note on the next weekly run
      needsTastingNote: true,
      dedupeKey: dedupeKey(fields.brewery, fields.name),
      searchTokens: buildSearchTokens(fields.name, fields.brewery, fields.style),
      source,
      tapiIds: [],
      upcs: upc ? [upc] : [],
      ratingsCount: 0,
      createdAt: now,
      updatedAt: now
    };
    tx.set(ref, fresh);
    return fresh;
  });
  return beerView(id, doc);
}

/**
 * A scanned barcode → a catalog beer, or { beer: null } when nobody knows it
 * (the app then offers the label photo or typing).
 */
async function lookupUpc(rawUpc, { db = getFirestore(), fetchImpl = fetch } = {}) {
  const upc = normalizeUpc(rawUpc);
  if (!upc) throw new ServiceError(400, 'bad_upc', 'That barcode didn’t read right. Try again.');
  const known = await db.collection(COLLECTIONS.BEERS).where('upcs', 'array-contains', upc).limit(1).get();
  if (!known.empty) return { beer: beerView(known.docs[0].id, known.docs[0].data()), source: 'catalog' };
  let product = null;
  try {
    const res = await fetchImpl(OFF_URL(upc), {
      headers: { 'User-Agent': 'BeerJournal/1.0 (widget)' },
      signal: AbortSignal.timeout(6000)
    });
    if (res.ok) product = (await res.json()).product;
  } catch {
    product = null; // Open Food Facts down or slow: same as not found
  }
  const fields = fromOpenFoodFacts(product);
  if (!fields || !fields.name) return { beer: null, upc };
  return { beer: await resolve(fields, { upc, source: 'off', db }), source: 'openFoodFacts' };
}

module.exports = { resolve, lookupUpc, normalizeUpc, cleanInput, fromOpenFoodFacts };
