// backend/utils/sharedCache.js
//
// One answer for everybody who asks the same question within a few minutes:
// a bounded, timed cache where concurrent askers wait on the one load already
// running instead of each starting their own. For raw reads that don't depend
// on who is asking (a city's saves, the list of accounts). Whatever is cached
// here is shared between people, so anything about what one viewer may see
// must be applied AFTER reading from it, never before storing.

function sharedCache({ ttlMs, max = 50 } = {}) {
  const entries = new Map(); // key → { at, value }, oldest first
  const flights = new Map(); // key → the load in progress

  const get = (key, load, now = Date.now()) => {
    const hit = entries.get(key);
    if (hit && now - hit.at < ttlMs) return Promise.resolve(hit.value);
    const running = flights.get(key);
    if (running) return running;
    const flight = Promise.resolve().then(load).then((value) => {
      entries.delete(key);
      entries.set(key, { at: now, value });
      while (entries.size > max) entries.delete(entries.keys().next().value);
      return value;
    }).finally(() => flights.delete(key));
    flights.set(key, flight);
    return flight;
  };

  return { get, clear: () => { entries.clear(); flights.clear(); }, size: () => entries.size };
}

/**
 * A Map that forgets its oldest entry past `max`: for per-person caches that
 * would otherwise grow for as long as the server copy lives.
 */
function boundedMap(max) {
  const map = new Map();
  const set = map.set.bind(map);
  map.set = (key, value) => {
    map.delete(key);
    set(key, value);
    while (map.size > max) map.delete(map.keys().next().value);
    return map;
  };
  return map;
}

module.exports = { sharedCache, boundedMap };
