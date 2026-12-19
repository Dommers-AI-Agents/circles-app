// backend/services/search/placeAliases.js
//
// Nicknames for well-known places (config/placeAliases.json: "bofa" → bank
// of america, "chickfila" → chick fil a). The whole query, squashed, is
// looked up; a hit searches for the real name too. A store owner's own
// nicknames are on the venue (`aliases`) and indexed with its name. Pure.
const { aliases: TABLE } = require('../../config/placeAliases.json');
const { foldText } = require('../../utils/searchTokens');

const squash = (text) => foldText(text).replace(/[^a-z0-9]/g, '');

/** The real name a nickname stands for, or null */
function expand(query) {
  const key = squash(query);
  if (!key) return null;
  const name = TABLE[key];
  return name && squash(name) !== key ? name : null;
}

/** A venue's owner-set nicknames, cleaned: up to 10, 2–40 characters each */
function cleanVenueAliases(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  for (const raw of input) {
    const alias = String(raw || '').trim().replace(/\s+/g, ' ');
    if (alias.length < 2 || alias.length > 40) continue;
    if (!out.some((a) => a.toLowerCase() === alias.toLowerCase())) out.push(alias);
    if (out.length === 10) break;
  }
  return out;
}

module.exports = { TABLE, cleanVenueAliases, expand, squash };
