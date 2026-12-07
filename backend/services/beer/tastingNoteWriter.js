// backend/services/beer/tastingNoteWriter.js
//
// Wes (2026-12-07): show the brewery's description credited to them, and use
// AI only when it's weak. A beer flagged `needsTastingNote` (see
// descriptionQuality) gets ONE short original note, written once when it
// enters the catalog and stored on the beer — never per view, never per user.
// The app labels it "FavCircles tasting note" and still shows the brewery's
// own line, credited, when there is one.
//
// The note only describes what the facts support (style, ABV, IBU, the
// brewery's listed ingredients). It never invents awards, history or claims.

const { getFirestore } = require('../../config/firebase');
const { COLLECTIONS } = require('../../models/FirestoreModels');
const aiModels = require('../../config/aiModels');

const API_URL = 'https://api.anthropic.com/v1/messages';
const JOB = 'beerTastingNote';
const MAX_NOTE = 260;
const TIMEOUT_MS = 30000;
const DEFAULT_LIMIT = 150;

const SYSTEM = `You write short tasting notes for a beer app. For each beer you get its name, brewery, style, ABV, IBU and the brewery's own (short) description.
- Write 1–2 sentences, at most 240 characters, describing what a drinker can expect: look, aroma, flavor, body, finish.
- Base it ONLY on the style and the ingredients or flavors the brewery lists. Use typical traits of the style where the brewery says nothing.
- Never invent awards, history, ratings, origin stories, food the brewery didn't mention, or exact numbers not given.
- No hype words ("best", "amazing", "perfect"), no exclamation marks, no emojis, don't repeat the beer's name or brewery.
- Plain, friendly, specific. Example: "Hazy straw pour with mango and orange on the nose, soft pillowy body and a gentle bitter finish."`;

const TOOL = {
  name: 'tasting_note',
  description: 'The tasting note for this beer.',
  input_schema: {
    type: 'object',
    properties: { note: { type: 'string', description: '1–2 sentences, at most 240 characters.' } },
    required: ['note']
  }
};

/** The facts we hand the model for one beer. Pure. */
function promptFor(beer) {
  const line = (label, v) => (v == null || v === '' ? null : `${label}: ${v}`);
  return [
    line('Beer', beer.name),
    line('Brewery', beer.brewery),
    line('Style', beer.style),
    line('ABV', beer.abv != null ? `${beer.abv}%` : null),
    line('IBU', beer.ibu),
    line('Brewery description', beer.description)
  ].filter(Boolean).join('\n');
}

/** A model note cleaned for display; null when unusable. Pure. */
function cleanNote(text) {
  let note = String(text || '').replace(/\s+/g, ' ').replace(/!/g, '.').trim();
  if (note.length < 20) return null;
  if (note.length > MAX_NOTE) {
    const cut = note.slice(0, MAX_NOTE);
    const end = cut.lastIndexOf('.');
    note = end > 80 ? cut.slice(0, end + 1) : `${cut.replace(/\s+\S*$/, '')}…`;
  }
  return note;
}

async function writeNote(beer, { fetchImpl = fetch } = {}) {
  const model = aiModels.modelFor(JOB);
  const res = await fetchImpl(API_URL, {
    method: 'POST',
    headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      max_tokens: 300,
      system: SYSTEM,
      messages: [{ role: 'user', content: promptFor(beer) }],
      tools: [TOOL],
      tool_choice: { type: 'tool', name: TOOL.name }
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`Tasting note model answered ${res.status}`);
  const body = await res.json();
  const block = (body.content || []).find(b => b.type === 'tool_use');
  return { note: cleanNote(block && block.input && block.input.note), model, cents: aiModels.costCents(body.usage, model) };
}

/**
 * Write notes for beers that need one and don't have one yet, up to `limit`
 * per run (the Friday sync calls this after the tap lists). Idempotent: a beer
 * with a note is never sent again.
 */
async function writeMissingTastingNotes({ limit = DEFAULT_LIMIT, dryRun = false, db = getFirestore(), fetchImpl = fetch } = {}) {
  if (!process.env.ANTHROPIC_API_KEY) return { skipped: 'no ANTHROPIC_API_KEY' };
  const snap = await db.collection(COLLECTIONS.BEERS).where('needsTastingNote', '==', true).limit(limit).get();
  const due = snap.docs.filter(d => !d.data().tastingNote);
  if (dryRun) return { due: due.length, dryRun: true };
  let written = 0;
  let failed = 0;
  let cents = 0;
  for (const doc of due) {
    try {
      const out = await writeNote(doc.data(), { fetchImpl });
      cents += out.cents;
      if (!out.note) { failed++; continue; }
      await doc.ref.set({ tastingNote: out.note, tastingNoteModel: out.model, tastingNoteAt: new Date().toISOString(), needsTastingNote: false }, { merge: true });
      written++;
    } catch (error) {
      failed++;
      if (failed >= 5 && written === 0) break; // the model is down; try again next run
    }
  }
  return { due: due.length, written, failed, cents: Math.round(cents * 100) / 100 };
}

module.exports = { writeMissingTastingNotes, promptFor, cleanNote, JOB };
