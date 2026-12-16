// backend/scripts/loadtest/lib/population.js
//
// Who the simulated people are and what they own. Pure and deterministic:
// the same seed and sizes always give the same ids, names, friends and
// places, so minting and seeding can stop and start again without making
// duplicates, and two machines agree on the population without sharing a
// file.
//
// Real usage is skewed: most people have a handful of connections and a few
// dozen saves, a few have hundreds. Flat data (everyone has 5 of everything)
// makes every request cost the same and hides the expensive ones, so sizes
// here come from long-tailed draws.
const crypto = require('crypto');

/**
 * A stable id: `lt` + 16 hex. Hashed, so writes spread over the keyspace
 * (sequential ids make a Firestore hot spot). Letters and digits only, like
 * the server's own ids: some server code splits compound ids on `_`.
 */
const stableId = (kind, ...parts) => `lt${crypto.createHash('sha256').update(`${kind}:${parts.join(':')}`).digest('hex').slice(0, 16)}`;

/** A small seeded random stream (mulberry32). */
function rng(seedText) {
  let a = crypto.createHash('sha256').update(String(seedText)).digest().readUInt32LE(0);
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A long-tailed whole number: median near `median`, rarely up to `max`. */
function longTail(random, median, max, min = 0) {
  // log-normal, sigma 1: p90 is about 3.6x the median, p99 about 10x
  const u1 = Math.max(random(), 1e-12);
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * random());
  return Math.max(min, Math.min(max, Math.round(median * Math.exp(z))));
}

// Where people are. Weighted: Charlotte is home (config/defaultLocation), the
// rest give the map queries more than one dense area to work in.
const CITIES = [
  { key: 'charlotte', name: 'Charlotte', state: 'NC', zip: '28202', lat: 35.2271, lng: -80.8431, weight: 40 },
  { key: 'raleigh', name: 'Raleigh', state: 'NC', zip: '27601', lat: 35.7796, lng: -78.6382, weight: 15 },
  { key: 'atlanta', name: 'Atlanta', state: 'GA', zip: '30303', lat: 33.7490, lng: -84.3880, weight: 15 },
  { key: 'nashville', name: 'Nashville', state: 'TN', zip: '37203', lat: 36.1627, lng: -86.7816, weight: 10 },
  { key: 'newyork', name: 'New York', state: 'NY', zip: '10012', lat: 40.7128, lng: -74.0060, weight: 12 },
  { key: 'austin', name: 'Austin', state: 'TX', zip: '78701', lat: 30.2672, lng: -97.7431, weight: 8 }
];
const CITY_WEIGHT = CITIES.reduce((n, c) => n + c.weight, 0);

function pickCity(random) {
  let roll = random() * CITY_WEIGHT;
  for (const city of CITIES) { roll -= city.weight; if (roll < 0) return city; }
  return CITIES[0];
}

const FIRST = ['Ava', 'Ben', 'Cara', 'Dev', 'Elle', 'Finn', 'Gia', 'Hank', 'Ivy', 'Jack', 'Kira', 'Leo', 'Mia', 'Noah', 'Opal', 'Pete', 'Quinn', 'Rosa', 'Sam', 'Tess', 'Uma', 'Vic', 'Wren', 'Xavi', 'Yara', 'Zane', 'Amir', 'Bea', 'Cole', 'Dana'];
const LAST = ['Abbott', 'Brooks', 'Chen', 'Diaz', 'Evans', 'Foster', 'Garcia', 'Hayes', 'Ito', 'Jones', 'Khan', 'Lopez', 'Moore', 'Nguyen', 'Owens', 'Patel', 'Reed', 'Shaw', 'Tran', 'Usher', 'Vega', 'Walsh', 'Young', 'Zhou'];

const CATEGORIES = [
  ['restaurant', 34], ['cafe', 14], ['bar', 12], ['retail', 10], ['attraction', 6], ['outdoor', 6],
  ['entertainment', 5], ['fitness', 4], ['service', 4], ['hotel', 3], ['healthcare', 2]
];
const CATEGORY_WEIGHT = CATEGORIES.reduce((n, c) => n + c[1], 0);
const pickCategory = (random) => {
  let roll = random() * CATEGORY_WEIGHT;
  for (const [name, weight] of CATEGORIES) { roll -= weight; if (roll < 0) return name; }
  return 'restaurant';
};

const VENUE_A = ['Golden', 'Blue', 'Little', 'Old', 'Urban', 'Lucky', 'Copper', 'Wild', 'Sunny', 'Quiet', 'Red', 'Green', 'Rustic', 'Corner', 'Midtown', 'Southside'];
const VENUE_B = ['Fox', 'Oak', 'Spoon', 'Anchor', 'Lantern', 'Fig', 'Robin', 'Harbor', 'Maple', 'Pearl', 'Finch', 'Canyon', 'Clover', 'Ember', 'Juniper', 'Willow'];
const VENUE_KIND = {
  restaurant: ['Kitchen', 'Grill', 'Table', 'Diner', 'Bistro'], cafe: ['Coffee', 'Cafe', 'Roasters', 'Bakery'],
  bar: ['Taproom', 'Bar', 'Brewing', 'Lounge'], retail: ['Goods', 'Market', 'Books', 'Outfitters'],
  attraction: ['Museum', 'Gallery', 'Gardens'], outdoor: ['Park', 'Trail', 'Greenway'],
  entertainment: ['Theater', 'Arcade', 'Lanes'], fitness: ['Gym', 'Yoga', 'Climbing'],
  service: ['Barbers', 'Cleaners', 'Salon'], hotel: ['Hotel', 'Inn'], healthcare: ['Dental', 'Clinic']
};
const STREETS = ['Main St', 'Oak Ave', 'Park Rd', 'Elm St', 'Central Ave', 'Mill Rd', 'Church St', 'Tryon St', 'Market St', 'Lake Dr'];
const CIRCLE_NAMES = ['Favorites', 'Want to Try', 'Date Night', 'Coffee', 'With the Kids', 'Weekend', 'Best Tacos', 'Patios', 'Work Lunch', 'Out of Town', 'Breweries', 'Brunch'];

/**
 * @param {{ seed?: string, users: number, venuesPerCity?: number }} sizes
 */
function createPopulation({ seed = 'favcircles', users, venuesPerCity = 2500 }) {
  const userCache = new Map();

  /** Person number `index` (0-based). */
  function user(index) {
    if (userCache.has(index)) return userCache.get(index);
    const random = rng(`${seed}:user:${index}`);
    const city = pickCity(random);
    const first = FIRST[Math.floor(random() * FIRST.length)];
    const last = LAST[Math.floor(random() * LAST.length)];
    const uid = stableId('user', seed, index);
    const person = {
      index, uid, city,
      firstName: first, lastName: last, displayName: `${first} ${last}`,
      // .invalid can never be delivered to (RFC 2606), and is not one of the
      // test-account addresses the server gives less work (hiddenAccounts)
      email: `${first}.${last}.${uid.slice(2)}@loadtest.invalid`.toLowerCase(),
      // a few blocks of jitter around the city centre: where their map opens
      lat: city.lat + (random() - 0.5) * 0.08, lng: city.lng + (random() - 0.5) * 0.08,
      daysOld: 3 + Math.floor(random() * 400)
    };
    if (userCache.size < 200000) userCache.set(index, person);
    return person;
  }

  /** Venue number `n` of a city: the shared record many people save. */
  function venue(cityIndex, n) {
    const city = CITIES[cityIndex];
    const random = rng(`${seed}:venue:${city.key}:${n}`);
    const category = pickCategory(random);
    const kinds = VENUE_KIND[category];
    const name = `${VENUE_A[Math.floor(random() * VENUE_A.length)]} ${VENUE_B[Math.floor(random() * VENUE_B.length)]} ${kinds[Math.floor(random() * kinds.length)]}`;
    // Dense in the middle, thinning out: two draws averaged pull toward the centre
    const spread = () => ((random() + random()) / 2 - 0.5) * 0.24; // about ±13 km
    const lat = city.lat + spread(); const lng = city.lng + spread();
    return {
      id: stableId('venue', seed, city.key, n), cityIndex, n, name, category,
      address: `${100 + Math.floor(random() * 9800)} ${STREETS[Math.floor(random() * STREETS.length)]}, ${city.name}, ${city.state} ${city.zip}`,
      lat, lng, city,
      rating: Math.round((3.4 + random() * 1.5) * 10) / 10,
      ratings: longTail(random, 180, 9000, 3),
      priceLevel: 1 + Math.floor(random() * 3)
    };
  }

  /**
   * Which venue someone saves: popular ones far more often (a few places are
   * on everyone's list), mostly in their own city, sometimes elsewhere.
   */
  function pickVenue(random, homeCityIndex) {
    const cityIndex = random() < 0.85 ? homeCityIndex : Math.floor(random() * CITIES.length);
    const n = Math.min(venuesPerCity - 1, Math.floor(venuesPerCity * Math.pow(random(), 2.2)));
    return venue(cityIndex, n);
  }

  /**
   * Who each person asked to connect with. Mostly people near them in the
   * list (a stand-in for "same town, same crowd"), a few anywhere. A pair
   * appears once, as (requester, other), however many times it is drawn.
   */
  function outgoingConnections(index, median = 6) {
    if (users < 2) return [];
    const random = rng(`${seed}:edges:${index}`);
    const count = Math.min(users - 1, longTail(random, median, 400));
    const chosen = new Set();
    for (let tries = 0; chosen.size < count && tries < count * 4; tries++) {
      const near = random() < 0.8;
      const offset = near ? 1 + Math.floor(Math.pow(random(), 2) * Math.min(users - 1, 400)) : 1 + Math.floor(random() * (users - 1));
      const other = (index + (random() < 0.5 ? offset : users - offset)) % users;
      if (other !== index) chosen.add(other);
    }
    return [...chosen];
  }

  /** Every accepted pair once, as [low, high, requester], plus each person's neighbours. Needs all users at once. */
  function buildGraph(median = 6) {
    const neighbours = Array.from({ length: users }, () => []);
    const pairs = [];
    const seen = new Set();
    for (let i = 0; i < users; i++) {
      for (const j of outgoingConnections(i, median)) {
        const low = Math.min(i, j); const high = Math.max(i, j);
        const key = low * users + high;
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push([low, high, i]);
        neighbours[low].push(high); neighbours[high].push(low);
      }
    }
    return { pairs, neighbours };
  }

  /** The circles someone owns and the saves in each. */
  function circlesOf(index, { circlesMedian = 3, placesMedian = 9 } = {}) {
    const me = user(index);
    const random = rng(`${seed}:circles:${index}`);
    const homeCityIndex = CITIES.indexOf(me.city);
    const count = longTail(random, circlesMedian, 25, 1);
    const names = [...CIRCLE_NAMES].sort(() => random() - 0.5);
    const circles = [];
    for (let c = 0; c < count; c++) {
      const roll = random();
      const privacy = roll < 0.45 ? 'myNetwork' : roll < 0.85 ? 'public' : 'private';
      const size = longTail(random, placesMedian, 400, 0);
      const venues = new Map();
      for (let tries = 0; venues.size < size && tries < size * 3; tries++) {
        const v = pickVenue(random, homeCityIndex);
        venues.set(v.id, v);
      }
      const circleId = stableId('circle', seed, index, c);
      circles.push({
        id: circleId, name: names[c % names.length] + (c >= names.length ? ` ${Math.floor(c / names.length) + 1}` : ''),
        privacy, daysOld: Math.floor(random() * me.daysOld),
        places: [...venues.values()].map((v, p) => ({
          id: stableId('place', seed, index, c, v.id), venue: v,
          daysOld: Math.floor(random() * me.daysOld), note: random() < 0.2 ? 'Go on a weekday. Ask for the patio.' : null,
          order: p
        }))
      });
    }
    return circles;
  }

  return { seed, users, venuesPerCity, user, venue, pickVenue, outgoingConnections, buildGraph, circlesOf };
}

/** An ISO time `days` days (and a bit) before `now`. */
const daysAgo = (days, now = Date.now(), jitter = 0) => new Date(now - days * 86400000 - Math.floor(jitter * 86400000)).toISOString();

module.exports = { stableId, rng, longTail, CITIES, createPopulation, daysAgo };
