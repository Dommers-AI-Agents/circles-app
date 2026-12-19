// backend/services/search/fuzzyWords.js
//
// Typo tolerance, the same rule the app uses on your own places
// (ios Protocols/PlaceSearchable fuzzyMatch): a typed word of 4+ letters may
// be one edit away from a word of the name (or that word's start), two
// edits for 8+ letters. Shorter words must be exact: too noisy. Pure.

/** Levenshtein distance, giving up past `limit` */
function editDistance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > limit) return limit + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Is `token` a typo of `word` (or of `word`'s start, while still typing)? */
function closeTo(token, word) {
  const n = token.length;
  if (n < 4) return false;
  const allowed = n >= 8 ? 2 : 1;
  if (Math.abs(word.length - n) <= allowed && editDistance(token, word, allowed) <= allowed) return true;
  return word.length > n && editDistance(token, word.slice(0, n), allowed) <= allowed;
}

/** Every typed word is in the name exactly (as a word start) or one typo away */
function nameMatchesLoosely(tokens, nameWords) {
  return tokens.every((t) => nameWords.some((w) => w.startsWith(t) || closeTo(t, w)));
}

module.exports = { closeTo, editDistance, nameMatchesLoosely };
