// backend/utils/searchTokens.js
//
// ONE tokenizer for every indexed text search (venues, people). Documents
// store `searchTokens` = every prefix of every word; a query anchors an
// array-contains on its longest word and checks the rest in memory. Writers
// and readers must split text the same way, which is why this lives in one
// place (the venue and query tokenizers had drifted: neither folded accents,
// so "Café" was stored as c/ca/caf and "cafe" never matched).

const MAX_WORD = 20;

/** Lowercase, accents off ("Café" → "cafe"), apostrophes joined ("Joe's" → "joes"). */
const foldText = (text) => String(text || '')
  .normalize('NFD')
  .replace(/[̀-ͯ]/g, '')
  .toLowerCase()
  .replace(/['’`]/g, '');

/** The words of a text, folded, each capped at MAX_WORD characters. */
const words = (text) => foldText(text)
  .split(/[^a-z0-9]+/)
  .filter(Boolean)
  .map(w => w.slice(0, MAX_WORD));

/**
 * Every prefix of every word across the given texts, de-duplicated. An
 * apostrophe both joins and splits ("Nickyo's" → nickyos… AND nickyo, s),
 * so a query typed either way matches, and so do readers that still split
 * on it (the pre-2026-10-29 tokenizer).
 */
const buildSearchTokens = (...texts) => {
  const tokens = new Set();
  const add = (w) => { for (let i = 1; i <= w.length; i++) tokens.add(w.slice(0, i)); };
  for (const text of texts) {
    for (const w of words(text)) add(w);
    for (const w of words(String(text || '').replace(/['\u2019`]/g, ' '))) add(w);
  }
  return [...tokens];
};

/** Small words an initialism usually skips ("Bank of America" → BOA as well as BOFA) */
const INITIALS_SKIP = new Set(['of', 'the', 'and', 'a', 'an', 'at', 'in', 'on', 'for', 'de', 'la', 'le', 'el', 'y']);

/**
 * The initials a name is known by (Wes, 2026-12-19: "Usps" never found
 * "United States Postal Service"). Names of 2+ words give their initials,
 * with and without the small words ("Bank of America" → boa, bofa); only
 * 3 to 8 letters count (shorter ones match everything, longer ones nothing).
 * Pure; the app's search keeps the same rule (Logic/NameInitials).
 */
const nameInitials = (name) => {
  const all = words(String(name || '').replace(/['\u2019`]/g, ''));
  if (all.length < 2) return [];
  const out = new Set();
  for (const list of [all, all.filter((w) => !INITIALS_SKIP.has(w))]) {
    if (list.length < 2) continue;
    const initials = list.map((w) => w[0]).join('');
    if (initials.length >= 3 && initials.length <= 8) out.add(initials);
  }
  return [...out];
};

/**
 * A venue's tokens: every word prefix of its name, plus its whole initials
 * ("usps"). Not their prefixes: "tea" or "bar" would then find every place
 * whose initials start that way.
 */
const buildVenueSearchTokens = (name, aliases = []) => {
  const tokens = new Set([...buildSearchTokens(name), ...nameInitials(name)]);
  // The owner's nicknames for the store ("The Robot") count like its name
  for (const alias of Array.isArray(aliases) ? aliases : []) {
    for (const t of buildSearchTokens(alias)) tokens.add(t);
    for (const t of nameInitials(alias)) tokens.add(t);
  }
  return [...tokens];
};

/** A query's words (what each stored token list must contain). */
const queryTokens = (query) => [...new Set(words(query))];

/** The word to anchor the indexed array-contains on: the longest (most selective). */
const anchorToken = (tokens) => tokens.reduce((a, b) => (b.length > a.length ? b : a), '');

/** Does a stored token list contain every query token? */
const hasAllTokens = (stored, tokens) => {
  const set = new Set(stored || []);
  return tokens.every(t => set.has(t));
};

module.exports = { foldText, words, buildSearchTokens, buildVenueSearchTokens, nameInitials, queryTokens, anchorToken, hasAllTokens, MAX_WORD };
