// backend/services/beer/descriptionQuality.js
//
// Wes (2026-12-07): show the brewery's own description, credited to them, and
// write our own tasting note only when theirs is weak. "Weak" = empty, very
// short, or nothing beyond the name/style/ABV we already show.

const { words } = require('../../utils/searchTokens');

const MIN_CHARS = 60;
const MIN_NEW_WORDS = 6;
// Words that add nothing on their own ("ABV 6.5%", "IPA", "beer").
const FILLER = new Set(['abv', 'ibu', 'beer', 'ale', 'a', 'an', 'the', 'and', 'of', 'with', 'is', 'our', 'this', 'by', 'brewed', 'style']);

/** True when a description should be replaced by a FavCircles tasting note. */
function descriptionIsWeak(description, { name, brewery, style } = {}) {
  const text = String(description || '').trim();
  if (text.length < MIN_CHARS) return true;
  const known = new Set([...words(name), ...words(brewery), ...words(style)]);
  const fresh = words(text).filter(w => !known.has(w) && !FILLER.has(w) && !/^\d+$/.test(w));
  return new Set(fresh).size < MIN_NEW_WORDS;
}

module.exports = { descriptionIsWeak, MIN_CHARS };
