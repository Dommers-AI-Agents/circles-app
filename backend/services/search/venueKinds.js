// backend/services/search/venueKinds.js
//
// The words a person types for WHAT a place is (Wes, 2026-12-19: "search
// anything in the box"): "pharmacy", "gas", "brunch", "post office". Built
// from the venue's Google types, Apple category, our category and its
// subcategory, plus the everyday words people use for them ("drugstore",
// "fuel", "mail"). Stored apart from the name tokens (`kindTokens`) so a
// place NAMED for the query still ranks above one that only IS one. Pure.
const { words } = require('../../utils/searchTokens');

// Type words that say nothing a person would search for
const GENERIC = new Set(['point', 'of', 'interest', 'establishment', 'premise', 'political', 'locality',
  'sublocality', 'route', 'street', 'address', 'geocode', 'plus', 'code', 'and', 'the', 'or', 'mkpoicategory']);

// A type (Google's snake_case, Apple's name, or ours) → the words people use
const SYNONYMS = {
  pharmacy: ['pharmacy', 'drugstore', 'drug', 'rx'], drugstore: ['pharmacy', 'drugstore'],
  gas_station: ['gas', 'fuel', 'petrol', 'station'], gasstation: ['gas', 'fuel', 'station'],
  electric_vehicle_charging_station: ['charging', 'ev', 'charger'], evcharger: ['charging', 'ev', 'charger'],
  post_office: ['post', 'office', 'mail', 'postal', 'shipping'], postoffice: ['post', 'office', 'mail', 'postal'],
  breakfast_restaurant: ['breakfast', 'brunch'], brunch_restaurant: ['brunch', 'breakfast'],
  coffee_shop: ['coffee', 'cafe'], cafe: ['cafe', 'coffee'], tea_house: ['tea'],
  bakery: ['bakery', 'pastry', 'bread'], dessert_shop: ['dessert', 'sweets'], ice_cream_shop: ['ice', 'cream', 'gelato'],
  bar: ['bar', 'drinks'], pub: ['pub', 'bar'], wine_bar: ['wine', 'bar'], brewery: ['brewery', 'beer', 'brewpub'],
  winery: ['winery', 'wine'], night_club: ['club', 'nightclub', 'dancing'], nightlife: ['nightlife', 'bar'],
  restaurant: ['restaurant', 'food', 'dinner', 'lunch'], fast_food_restaurant: ['fast', 'food'],
  pizza_restaurant: ['pizza'], mexican_restaurant: ['mexican', 'tacos'], italian_restaurant: ['italian'],
  japanese_restaurant: ['japanese', 'sushi'], sushi_restaurant: ['sushi'], chinese_restaurant: ['chinese'],
  thai_restaurant: ['thai'], indian_restaurant: ['indian'], seafood_restaurant: ['seafood', 'fish'],
  steak_house: ['steak', 'steakhouse'], hamburger_restaurant: ['burger', 'burgers'], sandwich_shop: ['sandwich', 'deli', 'subs'],
  barbecue_restaurant: ['bbq', 'barbecue'], vegan_restaurant: ['vegan'], vegetarian_restaurant: ['vegetarian'],
  supermarket: ['grocery', 'groceries', 'supermarket', 'market'], grocery_store: ['grocery', 'groceries', 'market'],
  convenience_store: ['convenience', 'store'], liquor_store: ['liquor', 'beer', 'wine'],
  gym: ['gym', 'fitness', 'workout'], fitness_center: ['gym', 'fitness', 'workout'], fitnesscenter: ['gym', 'fitness'],
  bank: ['bank', 'atm'], atm: ['atm', 'bank', 'cash'],
  hospital: ['hospital', 'er', 'emergency'], doctor: ['doctor', 'clinic'], dentist: ['dentist', 'dental'],
  veterinary_care: ['vet', 'veterinarian', 'animal'], hair_care: ['hair', 'salon', 'haircut'], barber_shop: ['barber', 'haircut'],
  beauty_salon: ['salon', 'beauty', 'nails'], nail_salon: ['nails', 'manicure'], spa: ['spa', 'massage'],
  car_repair: ['mechanic', 'auto', 'repair'], car_wash: ['car', 'wash'], parking: ['parking', 'garage'],
  hotel: ['hotel', 'lodging', 'stay'], lodging: ['hotel', 'lodging'],
  park: ['park'], playground: ['playground', 'kids'], dog_park: ['dog', 'park'], hiking_area: ['hiking', 'trail'],
  library: ['library', 'books'], book_store: ['books', 'bookstore'], movie_theater: ['movies', 'cinema', 'theater'],
  museum: ['museum'], art_gallery: ['art', 'gallery'], zoo: ['zoo', 'animals'], aquarium: ['aquarium'],
  church: ['church'], school: ['school'], university: ['university', 'college', 'campus'],
  hardware_store: ['hardware', 'tools'], home_improvement_store: ['hardware', 'home', 'improvement'],
  pet_store: ['pet', 'pets'], clothing_store: ['clothing', 'clothes'], shoe_store: ['shoes'],
  electronics_store: ['electronics'], florist: ['flowers', 'florist'], laundry: ['laundry', 'laundromat', 'dry', 'cleaner'],
  storage: ['storage'], shipping: ['shipping', 'mail'], airport: ['airport', 'flights'], train_station: ['train', 'station'],
  bus_station: ['bus', 'station'], transit_station: ['transit', 'station']
};

// What Google says a place serves (googleData.serves): "brunch" finds the
// 291 places that serve it though none has a brunch type (Wes, 2026-12-19)
const SERVES_WORDS = {
  breakfast: ['breakfast'], brunch: ['brunch'], lunch: ['lunch'], dinner: ['dinner'],
  beer: ['beer'], wine: ['wine'], vegetarian: ['vegetarian', 'veggie']
};

const stripApple = (s) => String(s || '').replace(/^MKPOICategory/, '');
// "PostOffice" → "post_office"
const appleToSnake = (s) => stripApple(s).replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();

/** Every kind word for a venue (folded, de-duplicated, no generic ones) */
function kindWords(venue = {}) {
  const types = [
    ...(Array.isArray(venue.googleTypes) ? venue.googleTypes : []),
    venue.googlePrimaryType, venue.applePoiCategory ? appleToSnake(venue.applePoiCategory) : null,
    venue.category, venue.subcategory
  ].filter((t) => typeof t === 'string' && t.trim());
  const out = new Set();
  const serves = (venue.googleData && venue.googleData.serves) || venue.serves || {};
  for (const [key, list] of Object.entries(SERVES_WORDS)) if (serves[key] === true) list.forEach((w) => out.add(w));
  for (const type of types) {
    const key = String(type).toLowerCase().replace(/\s+/g, '_');
    for (const w of SYNONYMS[key] || []) out.add(w);
    for (const w of words(type.replace(/_/g, ' '))) if (!GENERIC.has(w) && w.length >= 2) out.add(w);
  }
  return [...out];
}

/**
 * The stored tokens: each kind word, and its prefixes of 3+ letters so
 * "pharm" works while typing ("er", "ev" stay whole words only).
 */
function kindTokens(venue) {
  const tokens = new Set();
  for (const w of kindWords(venue)) {
    tokens.add(w);
    for (let i = 3; i < w.length; i++) tokens.add(w.slice(0, i));
  }
  return [...tokens].sort();
}

module.exports = { SERVES_WORDS, SYNONYMS, kindTokens, kindWords };
