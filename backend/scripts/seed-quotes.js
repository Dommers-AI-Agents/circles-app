// Loads the "A line for you" quote library (data/quotes/*.json) into the
// `quotes` collection. The JSON files are the source of truth (Wes,
// 2026-12-08: the catalog used to live only in Firestore). Upserts by id:
// a quote whose text, author, context and categories are unchanged isn't
// written. Never deletes; to retire a quote set "enabled": false in its file.
//
//   DRY_RUN=true node scripts/seed-quotes.js
//   node scripts/seed-quotes.js
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
// Initialize before anything grabs a Firestore handle
require('../config/firebase').initializeFirebase();
const { getFirestore } = require('../config/firebase');
const { CATEGORIES } = require('../services/quotesService');

const DRY_RUN = process.env.DRY_RUN === 'true';
const DIR = path.join(__dirname, '..', 'data', 'quotes');
const VALID = new Set(CATEGORIES.map((c) => c.id));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

(async () => {
  const rows = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort()
    .flatMap((f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')));
  const ids = new Set();
  for (const q of rows) {
    if (!q.id || !q.text || ids.has(q.id)) throw new Error(`Bad or duplicate quote id: ${q.id}`);
    ids.add(q.id);
    const bad = (q.categories || []).filter((c) => !VALID.has(c));
    if (!q.categories || !q.categories.length || bad.length) throw new Error(`Quote ${q.id}: bad categories ${bad.join(',')}`);
  }
  const db = getFirestore();
  const existing = new Map((await db.collection('quotes').get()).docs.map((d) => [d.id, d.data()]));
  let written = 0;
  let batch = db.batch();
  for (const q of rows) {
    const old = existing.get(q.id);
    const data = { text: q.text, author: q.author || null, categories: q.categories, enabled: q.enabled !== false, ...(q.context ? { context: q.context } : {}) };
    if (old && ['text', 'author', 'categories', 'enabled', 'context'].every((k) => same(old[k], data[k]))) continue;
    written += 1;
    if (!DRY_RUN) {
      batch.set(db.collection('quotes').doc(q.id), { ...data, updatedAt: new Date().toISOString() }, { merge: true });
      if (written % 400 === 0) { await batch.commit(); batch = db.batch(); }
    }
  }
  if (!DRY_RUN) await batch.commit();
  const notInFiles = [...existing.keys()].filter((id) => !ids.has(id));
  console.log(`${rows.length} quotes in files, ${written} ${DRY_RUN ? 'would be ' : ''}written; in Firestore but not in files: ${notInFiles.length}`);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
