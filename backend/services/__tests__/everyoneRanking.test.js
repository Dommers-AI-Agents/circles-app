// People on FavCircles: people you may know, then near you, then everyone
// else (Wes, 2026-12-10)
const { rankEveryone, knownPeople, countKnownBy } = require('../everyoneRanking');

const CLT = { latitude: 35.2271, longitude: -80.8431 };
const nearCLT = { latitude: 35.21, longitude: -80.86 };       // ~2.5 km
const gastonia = { latitude: 35.2621, longitude: -81.1873 };  // ~31 km
const tucson = { latitude: 32.2226, longitude: -110.9747 };
const NOW = Date.parse('2026-12-10T12:00:00Z');

const c = (id, extra = {}) => ({ id, placesCount: 5, joinedMs: 0, lastActiveMs: 0, coords: null, ...extra });

test('people you may know, then near you (nearest first), then everyone else', () => {
  const ids = rankEveryone([
    c('bigFarAway', { placesCount: 71, coords: tucson }),
    c('gastonia', { coords: gastonia }),
    c('friendOfFriend', { coords: tucson }),
    c('nearby', { coords: nearCLT }),
    c('followsMe'),
    c('noLocation', { placesCount: 40 })
  ], {
    origin: CLT,
    knownByCount: new Map([['friendOfFriend', 2]]),
    followsYou: new Set(['followsMe']),
    now: NOW
  }).map((r) => r.id);
  expect(ids).toEqual(['friendOfFriend', 'followsMe', 'nearby', 'gastonia', 'bigFarAway', 'noLocation']);
});

test('more people you know ranks higher; a follow back breaks a tie', () => {
  const ids = rankEveryone([c('one'), c('three'), c('oneFollowsMe')], {
    knownByCount: new Map([['one', 1], ['three', 3], ['oneFollowsMe', 1]]),
    followsYou: new Set(['oneFollowsMe'])
  }).map((r) => r.id);
  expect(ids).toEqual(['three', 'oneFollowsMe', 'one']);
});

test('inside a tier, new-to-you first, then people you follow, then open requests', () => {
  const ids = rankEveryone([c('pending', { coords: nearCLT }), c('followed', { coords: nearCLT }), c('new', { coords: nearCLT })], {
    origin: CLT, following: new Set(['followed']), pending: new Set(['pending'])
  }).map((r) => r.id);
  expect(ids).toEqual(['new', 'followed', 'pending']);
});

test('no location for you: no near tier, everyone else by collection size', () => {
  const ranked = rankEveryone([c('small', { placesCount: 2, coords: nearCLT }), c('big', { placesCount: 50 })], {});
  expect(ranked.map((r) => r.id)).toEqual(['big', 'small']);
  expect(ranked.every((r) => r.tier === 2)).toBe(true);
});

test('the people you know: connections and follows, never the default accounts or blocked', () => {
  const known = knownPeople({ viewerId: 'me', connectedIds: ['ana', 'wes'], following: ['ben', 'me', 'blocked'],
    defaultIds: new Set(['wes']), excludeIds: new Set(['blocked']) });
  expect([...known].sort()).toEqual(['ana', 'ben']);
  const counts = countKnownBy(new Map([['ana', ['x', 'y', 'x']], ['ben', ['x']]]));
  expect(counts.get('x')).toBe(2);
  expect(counts.get('y')).toBe(1);
});
