// backend/services/storeAbout.js
//
// A store website's About when the owner hasn't written one (Wes, 2026-12-10:
// Sal's Bakery's page looked fuller than Finders' Coffee's because Finders
// had no About; "Yes do both"):
//
//   1. the owner's own description, always first;
//   2. else the store's story in its own words, imported once from its own
//      website (venue.siteAbout, written by services/storeAboutImport.js);
//   3. else a short intro written here from facts we hold (what kind of
//      place, the street and city, how you can eat or shop there, its Google
//      rating). Built on each render, so it never goes stale.
//
// The imported story never goes into the shared `description`: that is the
// owner's (venueDetailsService), and theirs replaces this the moment they
// write one. STORE_ABOUT_FILL=0 turns 2 and 3 off.

// Only kinds that are right for every store filed under them: "fitness"
// holds tennis courts and skydiving, "service" barbers and battery shops, so
// those just say where they are (2026-12-10 review of all 106 intros)
const KIND = {
  cafe: 'café', coffee: 'coffee shop', restaurant: 'restaurant', bar: 'bar', bakery: 'bakery', retail: 'store',
  salon: 'salon', brewery: 'brewery', winery: 'winery', hotel: 'hotel', market: 'market', grocery: 'market',
  dessert: 'dessert shop', pizza: 'pizza place'
};

const article = (word) => (/^[aeiou]/i.test(word) ? 'an' : 'a');

/** "Central Ave" from "1500 Central Ave, Charlotte, NC 28205"; null when the address doesn't start with a street. Pure. */
function streetOf(address) {
  const first = String(address || '').split(',')[0].trim();
  const m = /^\d+[a-z]?\s+(.+)$/i.exec(first);
  if (!m) return null;
  const street = m[1].replace(/\s+(suite|ste\.?|unit|#)\s*.*$/i, '').trim();
  return street.length >= 3 && street.length <= 40 ? street : null;
}

/** "Charlotte, NC" from an address. Pure. */
function cityOf(address) {
  const parts = String(address || '').split(',').map((x) => x.trim()).filter(Boolean)
    .filter((x) => !/^(united states|usa|us)$/i.test(x))
    .filter((x) => !/^\d{5}(-\d{4})?$/.test(x));
  if (parts.length < 3) return null;
  const state = parts[parts.length - 1].replace(/\s*\d{5}(-\d{4})?$/, '').trim();
  return [parts[parts.length - 2], state].filter(Boolean).join(', ') || null;
}

const joinWords = (list) => (list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}`);

/**
 * The written intro: two or three plain sentences from facts only. Null when
 * there's too little to say. Pure.
 */
function factIntro({ name, category, address, googleData } = {}) {
  const g = googleData || {};
  const kind = KIND[String(category || '').toLowerCase()] || null;
  const street = streetOf(address);
  const city = cityOf(address);
  const where = street && city ? `on ${street} in ${city}` : city ? `in ${city}` : null;
  if (!name || (!kind && !where)) return null;
  const sentences = [];
  sentences.push(kind ? `${name} is ${article(kind)} ${kind}${where ? ` ${where}` : ''}.` : `${name} is ${where}.`);
  const ways = [];
  if (g.dineIn) ways.push('dine in');
  if (g.takeout) ways.push('take it to go');
  if (g.delivery) ways.push('get it delivered');
  if (g.curbsidePickup) ways.push('pick up at the curb');
  if (ways.length) sentences.push(`You can ${joinWords(ways)}${g.reservable ? ', and reservations are taken' : ''}.`);
  else if (g.reservable) sentences.push('Reservations are taken.');
  if (typeof g.rating === 'number' && g.rating >= 4 && (g.userRatingsTotal || 0) >= 5) {
    sentences.push(`It's rated ${(Math.round(g.rating * 10) / 10).toFixed(1)} stars on Google from ${g.userRatingsTotal} reviews.`);
  }
  return sentences.join(' ');
}

const fillOn = () => process.env.STORE_ABOUT_FILL !== '0';

/**
 * The About a store page shows: { text, source: 'owner'|'website'|'written', from }.
 * `ownerText` is the owner's description already cleaned (aboutText). Pure.
 */
function aboutFor({ ownerText, venue, place }) {
  if (ownerText) return { text: ownerText, source: 'owner', from: null };
  if (!fillOn()) return { text: null, source: null, from: null };
  const story = venue && venue.siteAbout && venue.siteAbout.text;
  if (story) {
    let from = null;
    try { from = new URL(venue.siteAbout.sourceUrl).hostname.replace(/^www\./, ''); } catch (e) { /* no credit line */ }
    return { text: story, source: 'website', from };
  }
  const text = factIntro({
    name: (place && place.name) || (venue && venue.venueName),
    category: (venue && venue.category) || (place && place.category),
    address: (venue && venue.placeAddress) || (place && place.address),
    googleData: place && place.googleData
  });
  return { text, source: text ? 'written' : null, from: null };
}

module.exports = { factIntro, aboutFor, streetOf, cityOf };
