// backend/services/beer/beerKeys.js
//
// One beer = one catalog doc. Two people typing "Hazy Little Thing" from
// "Sierra Nevada Brewing Co." and "sierra nevada" must land on the same beer,
// so the key folds case/accents (utils/searchTokens.foldText) and drops the
// brewery's company words. The doc id is a hash of the key, so resolving a
// beer is a single get, never a query. The app's BeerNameNormalizer must
// produce the same key (a shared test vector list keeps them in step).

const crypto = require('crypto');
const { words } = require('../../utils/searchTokens');

// Words that name the company, not the brewery ("Brewing Co.", "Brewery").
const BREWERY_NOISE = new Set([
  'brewing', 'brewery', 'breweries', 'brewers', 'brewhouse', 'brew', 'co', 'company', 'inc', 'llc', 'ltd',
  'the', 'and', 'beer', 'beers', 'craft', 'ales', 'aleworks', 'project', 'works', 'cervejaria', 'brauerei', 'brasserie', 'birrificio'
]);
const NAME_NOISE = new Set(['the']);

const keyWords = (text, noise) => {
  const all = words(text);
  const kept = all.filter(w => !noise.has(w));
  return (kept.length ? kept : all).join(' ');
};

/** "sierra nevada|hazy little thing" — the dedupe key for a brewery + beer name. */
function dedupeKey(brewery, name) {
  return `${keyWords(brewery, BREWERY_NOISE)}|${keyWords(name, NAME_NOISE)}`;
}

/** Catalog doc id for a key: 20 hex chars of its SHA-1. */
function beerIdFor(brewery, name) {
  return crypto.createHash('sha1').update(dedupeKey(brewery, name)).digest('hex').slice(0, 20);
}

module.exports = { dedupeKey, beerIdFor };
