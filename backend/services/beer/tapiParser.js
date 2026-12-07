// backend/services/beer/tapiParser.js
//
// Reads a venue's public Tapi tap list page (https://www.tapimenus.com/<venue>).
// The page is a Next.js app: the beers ride inside the React Server Component
// payload as `self.__next_f.push([1,"<json-escaped text>"])` chunks. We join
// the chunks, find the first non-empty `"beers":[{` array and JSON-parse it.
// Pure: no network, no Firestore (tests feed it a synthetic page).

const crypto = require('crypto');

/** The joined text of every `self.__next_f.push([1,"…"])` chunk. */
function flightText(html) {
  const out = [];
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let m;
  while ((m = re.exec(String(html || '')))) {
    try { out.push(JSON.parse(m[1])); } catch { /* a chunk we can't read carries no beers */ }
  }
  return out.join('');
}

/** The JSON array starting at `start` (a '['), by bracket matching outside strings. */
function sliceArray(text, start) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/** Raw Tapi beer rows from the page HTML; [] when the page carries none. */
function extractTapiBeers(html) {
  const text = flightText(html);
  const marker = '"beers":[{';
  const at = text.indexOf(marker);
  if (at < 0) return [];
  const json = sliceArray(text, at + '"beers":'.length);
  if (!json) return [];
  try {
    const rows = JSON.parse(json);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

const clean = (v) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s && s !== 'null' ? s : null;
};
const num = (v) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/** Pour sizes: drinkContainers is a JSON string of {price, ouncesName, ouncesValue, calories}. */
function parsePours(value) {
  let rows = value;
  if (typeof rows === 'string') {
    try { rows = JSON.parse(rows); } catch { rows = []; }
  }
  if (!Array.isArray(rows)) return [];
  return rows
    .map(r => ({
      label: clean(r.ouncesName),
      oz: num(r.ouncesValue),
      price: num(r.price),
      calories: num(r.calories)
    }))
    .filter(p => p.label || p.oz)
    .slice(0, 6);
}

/** A raw Tapi row → our tap shape; null without a name and id. */
function normalizeTapiBeer(row) {
  const tapiId = clean(row && (row.vendorBeerId || row.id));
  const name = clean(row && row.name);
  if (!tapiId || !name) return null;
  const abv = num(row.abv);
  const ibu = num(row.ibu);
  return {
    tapiId,
    name,
    brewery: clean(row.brewery_name),
    breweryCity: clean(row.brewery_cityState),
    style: clean(row.style),
    category: clean(row.category),
    abv: abv != null && abv > 0 && abv < 70 ? abv : null,
    ibu: ibu != null && ibu > 0 && ibu < 300 ? ibu : null,
    description: clean(row.description),
    menu: clean(row.menu_name),
    isLocal: row.isLocal === true,
    tapNumber: num(row.tapId),
    pours: parsePours(row.drinkContainers),
    updatedAt: clean(row.updated_at)
  };
}

/** Tap rows from a page, normalized and de-duplicated by tapiId. */
function parseTapList(html) {
  const seen = new Set();
  const taps = [];
  for (const raw of extractTapiBeers(html)) {
    const tap = normalizeTapiBeer(raw);
    if (!tap || seen.has(tap.tapiId)) continue;
    seen.add(tap.tapiId);
    taps.push(tap);
  }
  return taps;
}

/**
 * One hash for the whole list. Equal fingerprints = nothing changed, so the
 * weekly check stops with zero writes (Wes, 2026-12-07: "least processing power").
 */
function fingerprint(taps) {
  const lines = taps
    .map(t => [t.tapiId, t.updatedAt || '', t.menu || '', JSON.stringify(t.pours)].join('|'))
    .sort();
  return crypto.createHash('sha1').update(lines.join('\n')).digest('hex');
}

module.exports = { flightText, extractTapiBeers, normalizeTapiBeer, parsePours, parseTapList, fingerprint };
