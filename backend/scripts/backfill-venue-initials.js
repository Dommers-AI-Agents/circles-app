#!/usr/bin/env node
// Venue names are found by their initials (Wes, 2026-12-19: "Usps" never
// found United States Postal Service). New and renamed venues get them on
// write (models/GlobalPlace buildSearchTokens); this adds them to the venues
// already in the catalog. Only adds tokens, never removes any. Idempotent.
// DRY_RUN=true reports without writing.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { initializeFirebase, getFirestore, FieldValue } = require('../config/firebase');
initializeFirebase();
const db = getFirestore();
const { GLOBAL_COLLECTIONS } = require('../models/GlobalPlace');
const { nameInitials } = require('../utils/searchTokens');

const DRY = process.env.DRY_RUN === 'true';
const PAGE = 500;

(async () => {
  const counts = { venues: 0, withInitials: 0, updated: 0 };
  const examples = [];
  let last = null;
  for (;;) {
    let q = db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).orderBy('__name__').select('name', 'searchTokens').limit(PAGE);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    let batch = db.batch(); let inBatch = 0;
    for (const doc of snap.docs) {
      counts.venues += 1;
      const initials = nameInitials(doc.get('name'));
      if (initials.length === 0) continue;
      counts.withInitials += 1;
      const have = new Set(doc.get('searchTokens') || []);
      const add = [];
      for (const i of initials) if (!have.has(i)) add.push(i);
      if (add.length === 0) continue;
      counts.updated += 1;
      if (examples.length < 8) examples.push(`${doc.get('name')} → ${initials.join(', ')}`);
      if (!DRY) { batch.update(doc.ref, { searchTokens: FieldValue.arrayUnion(...add) }); inBatch += 1; }
    }
    if (inBatch > 0) await batch.commit();
    last = snap.docs[snap.docs.length - 1];
    if (snap.size < PAGE) break;
  }
  console.log(`${DRY ? '[dry run] ' : ''}${JSON.stringify(counts)}`);
  examples.forEach((e) => console.log('  ', e));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
