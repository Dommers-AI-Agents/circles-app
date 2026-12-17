#!/usr/bin/env node
// Reels for You: put the clips that are about a place on the map (Wes,
// 2026-12-17: "the first three reels were of content from India while I'm in
// charlotte"). Idempotent; DRY_RUN=true writes nothing.
//
// 1. Active clips with no position and no named place are read again by the
//    tagger (it now also names a region or country, "India", "Japan").
// 2. Every clip with a named city and no position gets one from our own
//    venues in that city (services/reels/reelCityLocator); the rest keep no
//    position and the feed treats them as far away.
// 3. The served catalog is rebuilt.
//
//   DRY_RUN=true node scripts/backfill-reel-clip-places.js
//   node scripts/backfill-reel-clip-places.js
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const geofire = require('geofire-common');
const { initializeFirebase, getFirestore } = require('../config/firebase');
const { tagClips } = require('../services/reels/reelTagger');
const { locateCity } = require('../services/reels/reelCityLocator');
const { rebuildCatalog } = require('../services/reels/reelCatalog');

const DRY = process.env.DRY_RUN === 'true';

(async () => {
  initializeFirebase();
  const db = getFirestore();
  const snap = await db.collection('reelClips').where('status', '==', 'active').get();
  const unplaced = snap.docs.filter((d) => !d.data().location);
  console.log(`active ${snap.size}, without a position ${unplaced.length}`);

  // 1. Name the place where the first reading named none
  const unnamed = unplaced.filter((d) => !d.data().aboutCity);
  const tags = await tagClips(unnamed.map((d) => ({ videoId: d.id, ...d.data() })));
  const named = new Map();
  for (const d of unnamed) {
    const tag = tags.byId.get(d.id);
    if (tag && tag.aboutCity) named.set(d.id, tag.aboutCity);
  }
  console.log(`read again ${unnamed.length} (tagger ${tags.enabled ? 'on' : 'OFF'}, ${tags.costCents}¢): ${named.size} now name a place`);

  // 2. Position from our venues in the named city
  const cache = new Map();
  const report = { placed: 0, elsewhere: 0, byCity: {} };
  let batch = db.batch();
  let pending = 0;
  for (const d of unplaced) {
    const clip = d.data();
    const aboutCity = clip.aboutCity || named.get(d.id) || null;
    if (!aboutCity) continue;
    const update = {};
    if (!clip.aboutCity) update.aboutCity = aboutCity;
    const city = await locateCity(db, aboutCity, cache);
    if (city) {
      report.placed++;
      report.byCity[city.cityKey] = (report.byCity[city.cityKey] || 0) + 1;
      Object.assign(update, {
        location: { lat: city.lat, lng: city.lng },
        geohash: geofire.geohashForLocation([city.lat, city.lng], 7),
        locationKind: 'city',
        metro: city.cityKey,
        interests: [...new Set([...(clip.interests || []), 'local'])]
      });
    } else {
      report.elsewhere++;
      if (report.elsewhere <= 25) console.log(`  elsewhere: ${aboutCity} | ${String(clip.title).slice(0, 60)}`);
    }
    if (!Object.keys(update).length) continue;
    if (!DRY) {
      batch.update(d.ref, update);
      if (++pending >= 400) { await batch.commit(); batch = db.batch(); pending = 0; }
    }
  }
  if (!DRY && pending) await batch.commit();
  console.log(`placed ${report.placed}, far away (named, not on our map) ${report.elsewhere}`);
  console.log(Object.entries(report.byCity).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}:${n}`).join(' | '));

  if (DRY) { console.log('DRY_RUN: nothing written'); process.exit(0); }
  console.log('catalog', await rebuildCatalog({ db }));
  process.exit(0);
})().catch((error) => { console.error(error); process.exit(1); });
