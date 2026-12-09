// Concerts, sports, theater and family shows from the Ticketmaster
// Discovery API (free key, 5,000 calls/day). Cached per ~5 km cell per day.
const geofire = require('geofire-common');
const { cached, fetchJson } = require('./cache');

const API_URL = 'https://app.ticketmaster.com/discovery/v2/events.json';
const SUGGEST_URL = 'https://app.ticketmaster.com/discovery/v2/suggest.json';
const RADIUS_MILES = 25;
const WINDOW_DAYS = 14;
const SKIP_STATUSES = new Set(['cancelled', 'canceled', 'postponed', 'offsale']);

/** The 16:9 image closest to 640 px wide (rows are ~100 pt). */
function pickImage(images) {
  if (!Array.isArray(images) || images.length === 0) return null;
  const wide = images.filter((img) => img && img.ratio === '16_9' && img.url);
  const pool = wide.length ? wide : images.filter((img) => img && img.url);
  if (!pool.length) return null;
  return pool.reduce((best, img) =>
    Math.abs((img.width || 0) - 640) < Math.abs((best.width || 0) - 640) ? img : best
  ).url;
}

/** One Ticketmaster event → the shared event shape; null when unshowable. */
function normalizeEvent(raw) {
  if (!raw || !raw.id || !raw.name || !raw.url) return null;
  const status = String(raw.dates?.status?.code || '').toLowerCase();
  if (SKIP_STATUSES.has(status)) return null;
  const start = raw.dates?.start || {};
  if (!start.localDate) return null;
  const venue = raw._embedded?.venues?.[0] || {};
  const lat = parseFloat(venue.location?.latitude);
  const lng = parseFloat(venue.location?.longitude);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);
  const classification = raw.classifications?.[0] || {};
  // Club access, parking and other add-ons are listed as events of their
  // own ("Reserve Access (Not A Game Ticket) - Broncos at Panthers")
  if (classification.type?.name === 'Upsell') return null;
  const genre = classification.genre?.name;
  const segment = classification.segment?.name;
  const price = Array.isArray(raw.priceRanges) ? raw.priceRanges[0] : null;
  return {
    id: `tm_${raw.id}`,
    source: 'ticketmaster',
    sourceName: 'Ticketmaster',
    name: String(raw.name),
    startLocalDate: start.localDate,
    startLocalTime: start.timeTBA || start.noSpecificTime ? null : (start.localTime || null),
    startUtc: start.dateTime || null,
    venueName: venue.name || null,
    venueAddress: venue.address?.line1 || null,
    city: venue.city?.name || null,
    lat: hasCoords ? lat : null,
    lng: hasCoords ? lng : null,
    category: genre && genre !== 'Undefined' ? genre : (segment && segment !== 'Undefined' ? segment : null),
    imageUrl: pickImage(raw.images),
    url: String(raw.url),
    priceMin: Number.isFinite(price?.min) ? price.min : null,
    priceMax: Number.isFinite(price?.max) ? price.max : null,
    currency: price?.currency || null,
    isFree: price && price.max === 0 ? true : null
  };
}

function normalizeEvents(payload) {
  const raw = payload?._embedded?.events;
  if (!Array.isArray(raw)) return [];
  return raw.map(normalizeEvent).filter(Boolean);
}

/** Ticketmaster wants second precision with a Z. */
const tmTime = (date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');

async function eventsNear(lat, lng, { now = new Date(), apiKey = process.env.TICKETMASTER_API_KEY } = {}) {
  if (!apiKey) return [];
  const key = `tm_${geofire.geohashForLocation([lat, lng], 5)}_${now.toISOString().slice(0, 10)}`;
  return cached(key, { memoryMs: 30 * 60 * 1000, storeMs: 6 * 60 * 60 * 1000, now: now.getTime() }, async () => {
    const params = new URLSearchParams({
      apikey: apiKey,
      latlong: `${lat},${lng}`,
      radius: String(RADIUS_MILES),
      unit: 'miles',
      startDateTime: tmTime(now),
      endDateTime: tmTime(new Date(now.getTime() + WINDOW_DAYS * 86400000)),
      sort: 'date,asc',
      size: '50',
      includeTBA: 'no',
      includeTest: 'no',
      locale: '*'
    });
    const payload = await fetchJson(`${API_URL}?${params}`, { label: 'Ticketmaster' });
    return payload ? normalizeEvents(payload) : null;
  });
}

// The Locals tab's search (Wes, 2026-11-04: "Panthers football"): anything
// Ticketmaster lists, not just the next two weeks' feed. Wider and longer
// than the feed; nothing within reach → the same search anywhere, so a team
// on the road still answers. Cached per query, ~40 km cell and day.
const SEARCH_RADIUS_MILES = 100;
const SEARCH_WINDOW_DAYS = 365;

const normQuery = (q) => String(q || '').toLowerCase().replace(/\s+/g, ' ').trim();

const fold = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Ticketmaster's keyword search matches whole words only, so a half-typed
 * "panth" found nothing while "panthers" found the game (Wes, 2026-12-09).
 * Its suggest endpoint does match prefixes: this finishes the query's last
 * word from the names it suggests ("panth" → "panthers"), most common
 * completion first. null when nothing finishes it. Pure.
 */
function completeQuery(query, suggestPayload) {
  const q = normQuery(query);
  const words = q.split(' ');
  const last = fold(words[words.length - 1]);
  if (last.length < 2) return null;
  const embedded = (suggestPayload && suggestPayload._embedded) || {};
  const names = ['attractions', 'events', 'venues'].flatMap((k) => (embedded[k] || []).map((x) => x && x.name).filter(Boolean));
  const counts = new Map();
  names.forEach((name, rank) => {
    for (const word of fold(name).split(/[^a-z0-9]+/)) {
      if (word.length > last.length && word.startsWith(last)) {
        const c = counts.get(word) || { n: 0, first: rank };
        c.n += 1;
        counts.set(word, c);
      }
    }
  });
  if (!counts.size) return null;
  const [best] = [...counts.entries()].sort((a, b) => (b[1].n - a[1].n) || (a[1].first - b[1].first));
  return [...words.slice(0, -1), best[0]].join(' ');
}

async function searchEvents(query, lat, lng, { now = new Date(), apiKey = process.env.TICKETMASTER_API_KEY } = {}) {
  const q = normQuery(query);
  if (!apiKey || q.length < 2) return { events: [], nearby: true };
  const hasPoint = Number.isFinite(lat) && Number.isFinite(lng);
  const cell = hasPoint ? geofire.geohashForLocation([lat, lng], 4) : 'any';
  const slug = q.replace(/[^a-z0-9 ]/g, '').replace(/ /g, '-').slice(0, 60);
  // tmq3: answers cached before half words were finished (2026-12-09) are not reused
  const key = `tmq3_${cell}_${slug}_${now.toISOString().slice(0, 10)}`;
  const ask = async (near, keyword = q) => {
    const params = new URLSearchParams({
      apikey: apiKey,
      keyword,
      startDateTime: tmTime(now),
      endDateTime: tmTime(new Date(now.getTime() + SEARCH_WINDOW_DAYS * 86400000)),
      sort: 'date,asc',
      size: '40',
      includeTBA: 'no',
      includeTest: 'no',
      locale: '*'
    });
    if (near) {
      params.set('latlong', `${lat},${lng}`);
      params.set('radius', String(SEARCH_RADIUS_MILES));
      params.set('unit', 'miles');
    }
    const payload = await fetchJson(`${API_URL}?${params}`, { label: 'Ticketmaster search' });
    return payload ? normalizeEvents(payload) : null;
  };
  // A half-typed last word: let Ticketmaster's suggest finish it
  const completed = async () => {
    // suggest answers 400 to `size`; leave it out
    const params = new URLSearchParams({ apikey: apiKey, keyword: q, locale: '*' });
    if (hasPoint) {
      params.set('latlong', `${lat},${lng}`);
      params.set('radius', String(SEARCH_RADIUS_MILES));
      params.set('unit', 'miles');
    }
    const payload = await fetchJson(`${SUGGEST_URL}?${params}`, { label: 'Ticketmaster suggest' });
    return payload ? completeQuery(q, payload) : null;
  };
  const run = async (keyword) => {
    if (hasPoint) {
      const near = await ask(true, keyword);
      if (near === null) return null;
      if (near.length) return { events: near, nearby: true };
    }
    const anywhere = await ask(false, keyword);
    return anywhere === null ? null : { events: anywhere, nearby: !hasPoint };
  };
  return cached(key, { memoryMs: 30 * 60 * 1000, storeMs: 6 * 60 * 60 * 1000, now: now.getTime() }, async () => {
    const first = await run(q);
    if (first === null || first.events.length) return first;
    const fuller = await completed();
    if (!fuller || fuller === q) return first;
    const second = await run(fuller);
    return second && second.events.length ? { ...second, completedQuery: fuller } : first;
  }, { events: [], nearby: true });
}

module.exports = { eventsNear, searchEvents, normalizeEvents, normalizeEvent, pickImage, completeQuery };
