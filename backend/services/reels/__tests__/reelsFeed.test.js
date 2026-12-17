// Reels for You feed (2026-12-15): near-first ranking, the rules that keep
// it varied, learning from watching, and the service's own edges.
const { rankPage, parseSession, sessionPlan, distanceKm, tierFor } = require('../reelRanker');
const { foldEvents, signalFor, isFastSkip } = require('../reelEventFolder');

const CLT = { lat: 35.2271, lng: -80.8431 };
const PHX = { lat: 33.4484, lng: -112.074 };
const GREENSBORO = { lat: 36.0726, lng: -79.792 }; // ~130 km
let n = 0;
const clip = (over = {}) => ({
  key: `yt:${String(n++).padStart(11, '0')}`, kind: 'youtube', interests: ['coffee'], channel: `ch${n}`,
  quality: 0.5, publishedAt: '2026-12-01T00:00:00Z', familySafe: true, ...over
});
const at = (p) => ({ lat: p.lat, lng: p.lng });
const NOW = new Date('2026-12-15T12:00:00Z').getTime();
const seeded = () => { let s = 7; return () => ((s = (s * 9301 + 49297) % 233280) / 233280); };

describe('distance and tiers', () => {
  test('Charlotte to Greensboro is the second tier; Phoenix is anywhere', () => {
    expect(tierFor(distanceKm(CLT, GREENSBORO))).toBe(1);
    expect(tierFor(distanceKm(CLT, PHX))).toBe(2);
    expect(tierFor(5)).toBe(0);
    expect(tierFor(null)).toBe(2);
  });
});

describe('near you first, widening only when it has to', () => {
  test('enough nearby: the page is all Charlotte (plus a capped few with no place)', () => {
    const near = Array.from({ length: 30 }, () => clip(at(CLT)));
    const far = Array.from({ length: 30 }, () => clip({ ...at(PHX), quality: 0.99 }));
    const page = rankPage({ candidates: [...far, ...near], profile: { interests: ['coffee'] }, origin: CLT, now: NOW, limit: 10, rng: seeded() });
    expect(page).toHaveLength(10);
    expect(page.every((c) => c.tier === 0)).toBe(true);
  });

  test('too little nearby: widens to the next tier, then anywhere', () => {
    const near = Array.from({ length: 3 }, () => clip(at(CLT)));
    const region = Array.from({ length: 4 }, () => clip(at(GREENSBORO)));
    const far = Array.from({ length: 30 }, () => clip(at(PHX)));
    const page = rankPage({ candidates: [...near, ...region, ...far], profile: { interests: ['coffee'] }, origin: CLT, now: NOW, limit: 10, rng: seeded() });
    expect(page).toHaveLength(10);
    expect(page.filter((c) => c.tier === 2).length).toBeGreaterThan(0);
    const firstFar = page.findIndex((c) => c.tier === 2);
    expect(page.slice(0, firstFar).length).toBeGreaterThan(0);
  });

  test("a far-away friend's Moment waits until the feed widens", () => {
    const near = Array.from({ length: 30 }, () => clip(at(CLT)));
    const nj = clip({ lat: 40.17, lng: -74.06, kind: 'moment', key: 'm:nj', channel: 'user:sal', quality: 1 });
    const page = rankPage({ candidates: [...near, nj], profile: { interests: ['coffee'] }, origin: CLT, now: NOW, limit: 10, rng: seeded() });
    expect(page.some((c) => c.key === 'm:nj')).toBe(false);
  });

  test('clips with no place fill at most 40% while near content exists', () => {
    const near = Array.from({ length: 30 }, () => clip(at(CLT)));
    const nowhere = Array.from({ length: 30 }, () => clip({ quality: 1, interests: ['coffee'] }));
    const page = rankPage({ candidates: [...near, ...nowhere], profile: { interests: ['coffee'] }, origin: CLT, now: NOW, limit: 10, rng: seeded() });
    expect(page.filter((c) => c.distanceKm === null).length).toBeLessThanOrEqual(4);
  });

  test('"Show places near me" off: distance no longer decides', () => {
    const near = Array.from({ length: 20 }, () => clip({ ...at(CLT), quality: 0.1 }));
    const far = Array.from({ length: 20 }, () => clip({ ...at(PHX), quality: 0.95 }));
    const page = rankPage({ candidates: [...near, ...far], profile: { interests: ['coffee'], nearMe: false }, origin: CLT, now: NOW, limit: 10, rng: seeded() });
    expect(page.filter((c) => c.tier === 2).length).toBeGreaterThan(5);
  });
});

describe('variety', () => {
  test('never the same channel twice in a row; at most 3 in a row on one interest', () => {
    const cands = [
      ...Array.from({ length: 20 }, (_, i) => clip({ ...at(CLT), channel: i % 2 ? 'same' : `c${i}`, interests: ['coffee'] })),
      ...Array.from({ length: 20 }, () => clip({ ...at(CLT), interests: ['food'], quality: 0.3 }))
    ];
    const page = rankPage({ candidates: cands, profile: { interests: ['coffee', 'food'] }, origin: CLT, now: NOW, limit: 12, rng: seeded() });
    for (let i = 1; i < page.length; i++) expect(page[i].channel === page[i - 1].channel).toBe(false);
    let run = 1;
    for (let i = 1; i < page.length; i++) {
      run = page[i].interests[0] === page[i - 1].interests[0] ? run + 1 : 1;
      expect(run).toBeLessThanOrEqual(3);
    }
  });

  test("a friend's Moment in every five when there are any", () => {
    const yt = Array.from({ length: 30 }, () => clip({ ...at(CLT), quality: 0.9 }));
    const moments = Array.from({ length: 3 }, (_, i) => clip({ ...at(CLT), kind: 'moment', key: `m:mom${i}`, channel: `user:u${i}`, quality: 0.1, interests: ['local'] }));
    const page = rankPage({ candidates: [...yt, ...moments], profile: { interests: ['coffee'] }, origin: CLT, now: NOW, limit: 10, rng: seeded() });
    expect(page.slice(0, 5).some((c) => c.kind === 'moment')).toBe(true);
    expect(page.slice(5, 10).some((c) => c.kind === 'moment')).toBe(true);
  });

  test('about one in seven explores outside your interests', () => {
    const mine = Array.from({ length: 30 }, () => clip({ ...at(CLT), interests: ['coffee'] }));
    const other = Array.from({ length: 10 }, () => clip({ ...at(CLT), interests: ['pets'] }));
    const page = rankPage({ candidates: [...mine, ...other], profile: { interests: ['coffee'] }, origin: CLT, now: NOW, limit: 14, rng: seeded() });
    expect(page.filter((c) => c.why === 'explore').length).toBeGreaterThanOrEqual(1);
    expect(page.filter((c) => c.why === 'explore').length).toBeLessThanOrEqual(3);
  });

  test('never repeats this session, hides Not for me and hidden channels, honors family-friendly only', () => {
    const a = clip(at(CLT)); const b = clip(at(CLT)); const c = clip({ ...at(CLT), channel: 'nope' }); const d = clip({ ...at(CLT), familySafe: false });
    const page = rankPage({ candidates: [a, b, c, d], profile: { interests: ['coffee'], hidden: { [b.key]: true }, hiddenChannels: ['nope'], familyOnly: true },
      origin: CLT, now: NOW, limit: 10, excluded: [a.key], rng: seeded() });
    expect(page).toHaveLength(0);
  });

  test('seen this week is skipped while there is enough else', () => {
    const seenOne = clip(at(CLT));
    const rest = Array.from({ length: 12 }, () => clip(at(CLT)));
    const page = rankPage({ candidates: [seenOne, ...rest], profile: { interests: ['coffee'], seen: { [seenOne.key]: '2026-12-14T00:00:00Z' } },
      origin: CLT, now: NOW, limit: 10, rng: seeded() });
    expect(page.some((c) => c.key === seenOne.key)).toBe(false);
  });
});

describe('far from home (2026-12-15 probe from Seattle)', () => {
  const SEA = { lat: 47.6062, lng: -122.3321 };
  test("friends' Moments from far away are mixed in, at most 2 in 5, and Charlotte 'local' isn't local there", () => {
    const moments = Array.from({ length: 12 }, (_, i) => clip({ ...at(CLT), kind: 'moment', key: `m:x${i}`, channel: `user:f${i}`, interests: ['food', 'local'], quality: 0.9 }));
    const yt = Array.from({ length: 30 }, () => clip({ interests: ['food'], quality: 0.5 }));
    const page = rankPage({ candidates: [...moments, ...yt], profile: { interests: ['food', 'local'] }, origin: SEA, now: NOW, limit: 10, rng: seeded() });
    expect(page).toHaveLength(10);
    for (let i = 0; i + 5 <= page.length; i++) expect(page.slice(i, i + 5).filter((c) => c.kind === 'moment').length).toBeLessThanOrEqual(2);
    expect(page.every((c) => !c.localNow)).toBe(true);
  });
});

describe('when they get bored, or hooked', () => {
  test('parses the session', () => {
    expect(parseSession('coffee:f,pets:c')).toEqual([{ interest: 'coffee', outcome: 'f' }, { interest: 'pets', outcome: 'c' }]);
    expect(sessionPlan(parseSession('coffee:w,coffee:f,food:f'))).toEqual({ kind: 'bored', avoid: ['coffee', 'food'] });
    expect(sessionPlan(parseSession('pets:c,pets:c,pets:c'))).toEqual({ kind: 'streak', interest: 'pets' });
    expect(sessionPlan(parseSession('pets:c,food:c,pets:c'))).toEqual({ kind: 'none' });
  });

  test('two fast swipes: the next clip is a sure bet from a different interest', () => {
    const coffee = Array.from({ length: 20 }, () => clip({ ...at(CLT), interests: ['coffee'], quality: 0.6 }));
    const sure = clip({ ...at(CLT), interests: ['food'], quality: 0.98 });
    const page = rankPage({ candidates: [...coffee, sure], profile: { interests: ['coffee', 'food'] }, origin: CLT, now: NOW, limit: 5,
      session: parseSession('coffee:f,coffee:f'), rng: seeded() });
    expect(page[0].key).toBe(sure.key);
    expect(page[0].why).toBe('bored-switch');
  });

  test('three finished in one interest: two more of it first', () => {
    const coffee = Array.from({ length: 20 }, () => clip({ ...at(CLT), interests: ['coffee'], quality: 0.2 }));
    const pets = Array.from({ length: 20 }, () => clip({ ...at(CLT), interests: ['pets'], quality: 0.9 }));
    const page = rankPage({ candidates: [...coffee, ...pets], profile: { interests: ['coffee', 'pets'] }, origin: CLT, now: NOW, limit: 5,
      session: parseSession('pets:c,pets:c,pets:c'), rng: seeded() });
    expect(page.slice(0, 2).every((c) => c.interests.includes('pets') && c.why === 'streak')).toBe(true);
  });
});

describe('learning from watching', () => {
  test('signals: finishing and liking count up, a fast swipe counts down, Not for me most', () => {
    expect(signalFor({ completed: true, watchedMs: 30000, durationMs: 30000, dwellMs: 30000 })).toBeCloseTo(1.0);
    expect(signalFor({ dwellMs: 800, watchedMs: 800, durationMs: 30000 })).toBeLessThan(0);
    expect(isFastSkip({ dwellMs: 800 })).toBe(true);
    expect(signalFor({ notForMe: true, dwellMs: 5000 })).toBeLessThan(-1);
    expect(signalFor({ unplayable: true, dwellMs: 100 })).toBe(0);
  });

  test('folds a batch: interest and channel scores, seen, hidden, clip counters, moment views', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    const { profile, clipDeltas, momentViews } = foldEvents({}, [
      { key: 'yt:AAAAAAAAAAA', kind: 'youtube', interests: ['coffee'], channel: 'c1', completed: true, watchedMs: 20000, durationMs: 20000, dwellMs: 20000, liked: true },
      { key: 'yt:BBBBBBBBBBB', kind: 'youtube', interests: ['pets'], channel: 'c2', dwellMs: 500, watchedMs: 500, durationMs: 20000, notForMe: true },
      { key: 'm:moment1', kind: 'moment', interests: ['local'], channel: 'user:u1', dwellMs: 6000, watchedMs: 6000, durationMs: 9000, hideChannel: true }
    ], now);
    expect(profile.scores.coffee).toBeGreaterThan(1);
    expect(profile.scores.pets).toBeLessThan(-1);
    expect(profile.channelScores.c1).toBeGreaterThan(0);
    expect(profile.hidden['yt:BBBBBBBBBBB']).toBe(true);
    expect(profile.hiddenChannels).toEqual(['user:u1']);
    expect(profile.seen['m:moment1']).toBe(now.toISOString());
    expect(clipDeltas.get('AAAAAAAAAAA')).toMatchObject({ impressions: 1, completes: 1, likes: 1 });
    expect(clipDeltas.get('BBBBBBBBBBB')).toMatchObject({ skips: 1, hides: 1 });
    expect(momentViews).toEqual(['moment1']);
    expect(profile.eventCount).toBe(3);
  });

  test('old learning fades: half after two weeks', () => {
    const { profile } = foldEvents({ scores: { coffee: 4 }, scoresAt: '2026-12-01T12:00:00Z' }, [], new Date('2026-12-15T12:00:00Z'));
    expect(profile.scores.coffee).toBeCloseTo(2, 1);
  });
});

describe('the service edges', () => {
  const { FakeFirestore } = require('../../../__fixtures__/fakeFirestore');
  const mockDb = new FakeFirestore({ namespaced: true });
  jest.doMock('../../../config/firebase', () => ({ getFirestore: () => mockDb, FieldValue: { increment: (n) => ({ __inc: n }) } }));
  jest.doMock('../../momentFeedService', () => ({
    visibleNetworkMoments: async () => ({ videos: [], userDoc: { data: () => ({}) } }),
    decorateMoments: async (v) => v
  }));
  const svc = require('../reelFeedService');

  test('cursor round-trips and junk cursors are ignored', () => {
    expect(svc.decodeCursor(svc.encodeCursor(['yt:a', 'm:b']))).toEqual(['yt:a', 'm:b']);
    expect(svc.decodeCursor('not base64 json')).toEqual([]);
  });

  test('events are clamped and unknown keys dropped', () => {
    const clean = svc.cleanEvents([
      { key: 'yt:AAAAAAAAAAA', interests: ['coffee', 'nope'], dwellMs: 1e12, liked: 'yes' },
      { key: 'bogus', liked: true },
      { key: 'm:abc', completed: true }
    ]);
    expect(clean).toHaveLength(2);
    expect(clean[0]).toMatchObject({ kind: 'youtube', interests: ['coffee'], dwellMs: 3600000, liked: false });
    expect(clean[1]).toMatchObject({ kind: 'moment', completed: true });
  });

  test('first-time interests come from the person’s own saves, never empty', async () => {
    mockDb.collection('places').doc('p1').set({ addedBy: 'u1', category: 'cafe' });
    mockDb.collection('places').doc('p2').set({ addedBy: 'u1', category: 'cafe' });
    mockDb.collection('places').doc('p3').set({ addedBy: 'u1', category: 'bar' });
    const got = await svc.getInterests('u1');
    expect(got.chosen).toBe(false);
    expect(got.interests).toEqual(expect.arrayContaining(['coffee', 'bars', 'local', 'comedy']));
    expect(got.options).toHaveLength(14);
    expect((await svc.getInterests('nobody')).interests.length).toBeGreaterThan(2);
  });

  test('saving interests: at least one, unknown ids dropped, toggles kept', async () => {
    await expect(svc.setInterests('u2', { interests: [] })).rejects.toMatchObject({ code: 'interests_empty' });
    const saved = await svc.setInterests('u2', { interests: ['pets', 'zzz'], nearMe: false, sound: false });
    expect(saved).toMatchObject({ chosen: true, interests: ['pets'], nearMe: false, sound: false, familyOnly: false });
  });
});

// Wes, 2026-12-17: "the first three reels were of content from India while
// I'm in charlotte … always supposed to start with content selected and
// nearest to you first".
describe('the page opens near you', () => {
  const profile = { interests: ['coffee', 'food'], scores: { food: 9 } };

  test('placeless clips never come before the first three near ones, however well they score', () => {
    const near = Array.from({ length: 30 }, () => clip({ ...at(CLT), quality: 0.3 }));
    const loved = Array.from({ length: 10 }, () => clip({ interests: ['food'], quality: 1 }));
    const page = rankPage({ candidates: [...loved, ...near], profile, origin: CLT, now: NOW, rng: seeded() });
    expect(page.slice(0, 3).every((c) => c.distanceKm !== null && c.distanceKm <= 25)).toBe(true);
    expect(page.filter((c) => c.distanceKm === null).length).toBeLessThanOrEqual(4);
  });

  test('a clip about a named place elsewhere is far, not "anywhere": it stays off a page that has near clips', () => {
    const near = Array.from({ length: 30 }, () => clip({ ...at(CLT), quality: 0.3 }));
    const amritsar = Array.from({ length: 10 }, () => clip({ interests: ['food'], quality: 1, elsewhere: true }));
    const page = rankPage({ candidates: [...amritsar, ...near], profile, origin: CLT, now: NOW, rng: seeded() });
    expect(page).toHaveLength(10);
    expect(page.some((c) => c.elsewhere)).toBe(false);
  });

  test('with nothing near, clips about elsewhere still fill the page, below general ones', () => {
    const general = Array.from({ length: 5 }, () => clip({ interests: ['food'], quality: 0.6 }));
    const amritsar = Array.from({ length: 10 }, () => clip({ interests: ['food'], quality: 0.6, elsewhere: true }));
    const page = rankPage({ candidates: [...amritsar, ...general], profile, origin: CLT, now: NOW, rng: seeded() });
    expect(page).toHaveLength(10);
    expect(page.slice(0, 3).every((c) => !c.elsewhere)).toBe(true);
  });

  test('near clips all from one channel: the page is still full', () => {
    const near = Array.from({ length: 30 }, () => clip({ ...at(CLT), channel: 'one' }));
    const other = Array.from({ length: 10 }, () => clip({ interests: ['food'] }));
    const page = rankPage({ candidates: [...near, ...other], profile, origin: CLT, now: NOW, rng: seeded() });
    expect(page.length).toBeGreaterThanOrEqual(8);
    expect(page[0].distanceKm).not.toBeNull();
  });
});
