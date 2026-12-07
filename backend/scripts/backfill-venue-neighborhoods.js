// Backfill: neighborhoods for canonical venues (globalPlaces) and every save's
// query cache. Idempotent (fills empty values only, never overwrites), logged.
//
// Free pass (always):
//   1. venue has googleData.addressParts (kept by every details call since
//      2026-12-07) but no neighborhood → Google's neighborhood
//   2. venue has none, but its saves carry the phone's Apple subLocality →
//      the most common one
//   3. venue has one → copied onto saves that lack it
//
// Google pass (OFF by default — a new call per venue, ~1.7¢ each on the legacy
// Place Details request SKU; Wes, 2026-10-29: never add calls without his OK):
//   GOOGLE_FETCH=true MAX_CALLS=50 node scripts/backfill-venue-neighborhoods.js
// asks only for address_components (Basic, no Contact/Atmosphere add-on).
// A dry run never calls Google (it only counts and prices the queue). Every
// answer is stamped (googleData.addressPartsCheckedAt), including "none" and
// errors like NOT_FOUND, so no venue is paid for twice.
//
// Usage:
//   DRY_RUN=true node scripts/backfill-venue-neighborhoods.js
//   node scripts/backfill-venue-neighborhoods.js

require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const admin = require('firebase-admin');
const path = require('path');

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(require(path.join(__dirname, '../config/firebase-service-account.json'))),
    storageBucket: 'circles-app-83b67.firebasestorage.app'
  });
}

const { getFirestore } = require('../config/firebase');
const { GLOBAL_COLLECTIONS } = require('../models/GlobalPlace');
const { addressPartsFromGoogle, neighborhoodFromGoogleParts } = require('../services/placeLocationDerivation');

const db = getFirestore();
const DRY_RUN = process.env.DRY_RUN === 'true';
const GOOGLE_FETCH = process.env.GOOGLE_FETCH === 'true';
const MAX_CALLS = process.env.MAX_CALLS ? parseInt(process.env.MAX_CALLS, 10) : 0;
const USD_PER_CALL = 0.017;
const pct = (n, t) => (t ? `${((100 * n) / t).toFixed(1)}%` : '0%');

async function fetchParts(googlePlaceId) {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  const qs = new URLSearchParams({ place_id: googlePlaceId, fields: 'address_components', language: 'en', key });
  const res = await fetch(`https://maps.googleapis.com/maps/api/place/details/json?${qs}`);
  if (!res.ok) return null;
  const body = await res.json();
  if (body.status !== 'OK') return { status: body.status };
  return { parts: addressPartsFromGoogle(body.result && body.result.address_components) };
}

async function main() {
  console.log('🏘️  Backfilling venue neighborhoods');
  console.log(`📊 Mode: ${DRY_RUN ? 'DRY RUN (no writes)' : 'LIVE RUN'}; Google pass: ${GOOGLE_FETCH ? `ON (max ${MAX_CALLS} calls)` : 'off'}`);
  const now = new Date().toISOString();

  const [venueSnap, saveSnap] = await Promise.all([
    db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).get(),
    db.collection('places').get()
  ]);
  const venues = venueSnap.docs.filter((d) => !d.data().deletedAt);
  const savesByVenue = new Map();
  saveSnap.docs.forEach((doc) => {
    const id = doc.data().globalPlaceId;
    if (!id || doc.data().deletedAt) return;
    if (!savesByVenue.has(id)) savesByVenue.set(id, []);
    savesByVenue.get(id).push(doc);
  });

  const before = venues.filter((d) => d.data().neighborhood).length;
  console.log(`📋 ${venues.length} venues; ${before} (${pct(before, venues.length)}) have a neighborhood`);

  const tally = { fromParts: 0, fromSaves: 0, fromGoogle: 0, googleCalls: 0, googleNone: 0, savesSynced: 0, failed: 0 };
  const sample = [];
  const googleQueue = [];

  for (const doc of venues) {
    const v = doc.data();
    let hood = v.neighborhood || null;
    let via = null;
    if (!hood) {
      const fromParts = neighborhoodFromGoogleParts(v.googleData && v.googleData.addressParts);
      if (fromParts) { hood = fromParts; via = 'fromParts'; }
    }
    if (!hood) {
      const counts = {};
      (savesByVenue.get(doc.id) || []).forEach((s) => {
        const n = (s.data().neighborhood || '').trim();
        if (n) counts[n] = (counts[n] || 0) + 1;
      });
      const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      if (top) { hood = top[0]; via = 'fromSaves'; }
    }
    const gd = v.googleData || {};
    if (!hood && v.googlePlaceId && !gd.addressParts && !gd.addressPartsCheckedAt) googleQueue.push(doc);
    if (!hood) continue;

    if (via) {
      tally[via]++;
      if (sample.length < 25) sample.push(`${v.name} → ${hood} (${via})`);
      if (!DRY_RUN) {
        try { await doc.ref.update({ neighborhood: hood, updatedAt: now }); } catch (e) { tally.failed++; console.error(`❌ ${doc.id}: ${e.message}`); continue; }
      }
    }
    const stale = (savesByVenue.get(doc.id) || []).filter((s) => s.data().neighborhood !== hood);
    tally.savesSynced += stale.length;
    if (!DRY_RUN && stale.length) {
      const batch = db.batch();
      stale.forEach((s) => batch.update(s.ref, { neighborhood: hood, updatedAt: now }));
      try { await batch.commit(); } catch (e) { tally.failed++; console.error(`❌ saves of ${doc.id}: ${e.message}`); }
    }
  }

  console.log(`\n🔎 Google pass candidates (Google id, no stored parts, no neighborhood): ${googleQueue.length} ≈ $${(googleQueue.length * USD_PER_CALL).toFixed(2)} if all fetched`);
  if (GOOGLE_FETCH && DRY_RUN) {
    console.log(`   (dry run: no Google calls; a live run would make up to ${Math.min(MAX_CALLS, googleQueue.length)})`);
  } else if (GOOGLE_FETCH && MAX_CALLS > 0) {
    for (const doc of googleQueue.slice(0, MAX_CALLS)) {
      tally.googleCalls++;
      let r = null;
      try { r = await fetchParts(doc.data().googlePlaceId); } catch (e) { tally.failed++; continue; }
      if (!r) { tally.failed++; continue; }   // HTTP/network trouble: try again another run
      const update = { 'googleData.addressPartsCheckedAt': now, updatedAt: now };
      if (!r.parts) {
        tally.googleNone++;
        await doc.ref.update(update);
        continue;
      }
      const hood = neighborhoodFromGoogleParts(r.parts);
      if (!hood) tally.googleNone++; else tally.fromGoogle++;
      if (sample.length < 40 && hood) sample.push(`${doc.data().name} → ${hood} (google)`);
      update['googleData.addressParts'] = r.parts;
      if (hood) update.neighborhood = hood;
      await doc.ref.update(update);
      if (hood) {
        const stale = (savesByVenue.get(doc.id) || []).filter((s) => s.data().neighborhood !== hood);
        if (stale.length) {
          const batch = db.batch();
          stale.forEach((s) => batch.update(s.ref, { neighborhood: hood, updatedAt: now }));
          await batch.commit();
          tally.savesSynced += stale.length;
        }
      }
    }
    console.log(`💵 Google calls made: ${tally.googleCalls} ≈ $${(tally.googleCalls * USD_PER_CALL).toFixed(2)}`);
  }

  sample.forEach((s) => console.log('   ', s));
  const after = before + tally.fromParts + tally.fromSaves + tally.fromGoogle;
  console.log(`\n✅ ${DRY_RUN ? 'Would fill' : 'Filled'}: ${tally.fromParts} from stored Google parts, ${tally.fromSaves} from saves, ${tally.fromGoogle} from Google calls (${tally.googleNone} had none)`);
  console.log(`   saves ${DRY_RUN ? 'to sync' : 'synced'}: ${tally.savesSynced}; failed: ${tally.failed}`);
  console.log(`   venues with a neighborhood: ${before} → ${after} (${pct(before, venues.length)} → ${pct(after, venues.length)})`);
  process.exit(tally.failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
