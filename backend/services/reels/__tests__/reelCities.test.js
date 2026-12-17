// The cities the reels import searches (Wes, 2026-12-17: Charlotte first,
// then nine more; "What if someone is in some other city in the US?").
jest.mock('firebase-admin/firestore', () => ({ FieldValue: { increment: (n) => ({ __inc: n }) } }));
const { PRIORITY_METROS, MAX_METROS } = require('../../../config/reelMetros');
const { planSearches, LEAD_SHARE } = require('../reelIngestPlan');
const { noteViewerCity, recentRequests, nearCount, ENOUGH_NEAR } = require('../reelCityRequests');
const { topMetros } = require('../reelIngestService');

describe('the launch list', () => {
  test('Charlotte first, then the nine Wes named, in his order', () => {
    expect(PRIORITY_METROS.map((m) => m.city)).toEqual(['Charlotte', 'Phoenix', 'New York', 'Los Angeles', 'San Francisco',
      'Atlanta', 'Raleigh', 'Denver', 'Austin', 'Chicago']);
    expect(PRIORITY_METROS.every((m) => Number.isFinite(m.lat) && Number.isFinite(m.lng) && /^[A-Z]{2}$/.test(m.stateCode))).toBe(true);
    expect(MAX_METROS).toBeGreaterThan(PRIORITY_METROS.length);
  });
});

describe("a night's searches across ten cities", () => {
  const plan = (day) => planSearches({ metros: PRIORITY_METROS, day, maxSearches: 60 });

  test('60 searches: half local, Charlotte keeps its share, the rest touch many cities', () => {
    const local = plan(5).filter((s) => s.metro);
    expect(plan(5)).toHaveLength(60);
    expect(local).toHaveLength(30);
    expect(local.filter((s) => s.metro === 'charlotte|NC')).toHaveLength(Math.ceil(30 * LEAD_SHARE));
    expect(new Set(local.map((s) => s.metro)).size).toBeGreaterThanOrEqual(8);
  });

  test('over three weeks every city has been searched, and searches name the city and state', () => {
    const seen = new Set();
    for (let day = 0; day < 21; day++) plan(day).forEach((s) => { if (s.metro) seen.add(s.metro); });
    expect(seen.size).toBe(PRIORITY_METROS.length);
    expect(plan(0).find((s) => s.metro === 'charlotte|NC').query).toMatch(/ Charlotte NC$/);
  });

  test('one city only: it gets the whole local half', () => {
    const only = planSearches({ metros: PRIORITY_METROS.slice(0, 1), day: 0, maxSearches: 10 });
    expect(only.filter((s) => s.metro === 'charlotte|NC')).toHaveLength(5);
  });
});

// A tiny Firestore double: geohash range reads for venues, a doc write, a where read
const makeDb = ({ venues = [], requests = [], summaries = [] } = {}) => {
  const writes = [];
  return {
    writes,
    collection: (name) => ({
      orderBy: () => ({ startAt: () => ({ endAt: () => ({ limit: () => ({
        get: async () => ({ docs: venues.map((v) => ({ data: () => v })) }) }) }) }) }),
      doc: (id) => ({ set: async (data, opts) => { writes.push({ name, id, data, opts }); } }),
      where: (field, op, value) => ({
        get: async () => ({ docs: (name === 'reelCityRequests' ? requests.filter((r) => r.lastAt >= value) : []).map((r) => ({ data: () => r })) }),
        limit: () => ({ get: async () => ({ docs: venues.filter((v) => v.cityKey === value).map((v) => ({ data: () => v })) }) })
      }),
      get: async () => ({ forEach: (fn) => summaries.forEach((s) => fn({ data: () => s })) })
    })
  };
};
const BOISE = { lat: 43.615, lng: -116.2023 };
const venue = (cityKey, p) => ({ cityKey, location: { coordinates: [p.lng, p.lat] } });

describe('a city asks for its own clips', () => {
  test('few clips near the viewer: the city of our nearest venue is noted once', async () => {
    const db = makeDb({ venues: [venue('boise|ID', { lat: 43.7, lng: -116.3 })] });
    const memory = new Map();
    expect(await noteViewerCity({ db, origin: BOISE, catalog: [], now: 1e12, memory })).toBe('boise|ID');
    expect(db.writes).toHaveLength(1);
    expect(db.writes[0]).toMatchObject({ name: 'reelCityRequests', id: 'boise_ID', opts: { merge: true },
      data: { cityKey: 'boise|ID', city: 'Boise', stateCode: 'ID', count: { __inc: 1 } } });
    // The record carries the venue's spot, never the viewer's own
    expect(db.writes[0].data.lat).toBeCloseTo(43.7, 5);
    // Again within half a day from the same area: nothing
    expect(await noteViewerCity({ db, origin: BOISE, catalog: [], now: 1e12 + 60000, memory })).toBeNull();
    expect(db.writes).toHaveLength(1);
  });

  test('plenty near, a launch city, or no venue of ours nearby: nothing is noted', async () => {
    const many = Array.from({ length: ENOUGH_NEAR }, () => ({ la: BOISE.lat, lo: BOISE.lng }));
    expect(nearCount(many, BOISE)).toBe(ENOUGH_NEAR);
    const served = makeDb({ venues: [venue('boise|ID', BOISE)] });
    expect(await noteViewerCity({ db: served, origin: BOISE, catalog: many, memory: new Map() })).toBeNull();
    const denver = { lat: 39.7392, lng: -104.9903 };
    const launch = makeDb({ venues: [venue('denver|CO', denver)] });
    expect(await noteViewerCity({ db: launch, origin: denver, catalog: [], memory: new Map() })).toBeNull();
    // A suburb of a launch city doesn't ask either (Tempe is 15 km from Phoenix)
    const tempe = { lat: 33.4255, lng: -111.94 };
    const suburb = makeDb({ venues: [venue('tempe|AZ', tempe)] });
    expect(await noteViewerCity({ db: suburb, origin: tempe, catalog: [], memory: new Map() })).toBeNull();
    expect(suburb.writes).toHaveLength(0);
    expect(await noteViewerCity({ db: makeDb(), origin: BOISE, catalog: [], memory: new Map() })).toBeNull();
    expect([...served.writes, ...launch.writes]).toHaveLength(0);
  });

  test('requests older than 30 days drop off; the most asked come first', async () => {
    const now = new Date('2026-12-17T12:00:00Z');
    const row = (cityKey, count, lastAt) => ({ cityKey, city: cityKey, stateCode: 'ID', lat: 1, lng: 2, count, lastAt });
    const db = makeDb({ requests: [row('a|ID', 1, '2026-12-16T00:00:00.000Z'), row('b|ID', 9, '2026-12-10T00:00:00.000Z'), row('old|ID', 50, '2026-10-01T00:00:00.000Z')] });
    expect((await recentRequests(db, { now })).map((r) => r.cityKey)).toEqual(['b|ID', 'a|ID']);
  });
});

describe("tonight's cities", () => {
  test('the launch list, then requested cities, then the busiest, never past the cap', async () => {
    const now = new Date('2026-12-17T12:00:00Z');
    const db = makeDb({
      requests: [{ cityKey: 'boise|ID', city: 'Boise', stateCode: 'ID', lat: 43.6, lng: -116.2, count: 3, lastAt: '2026-12-16T00:00:00.000Z' }],
      summaries: [{ cityCounts: { 'tempe|AZ': 40, 'charlotte|NC': 900 }, cityMeta: { 'tempe|AZ': { city: 'Tempe' } } }],
      venues: [venue('tempe|AZ', { lat: 33.42, lng: -111.94 })]
    });
    const metros = await topMetros(db, { now });
    expect(metros.slice(0, 10).map((m) => m.cityKey)).toEqual(PRIORITY_METROS.map((m) => m.cityKey));
    expect(metros.slice(10).map((m) => m.cityKey)).toEqual(['boise|ID', 'tempe|AZ']);
    expect(metros[11]).toMatchObject({ city: 'Tempe', stateCode: 'AZ' });
    expect((await topMetros(db, { now, max: 10 })).length).toBe(10);
  });
});

describe('tagging has a deadline', () => {
  const { tagClips } = require('../reelTagger');
  test('out of time: what was tagged is kept and the rest is reported', async () => {
    const flags = require('../../../config/flags');
    const spy = jest.spyOn(flags, 'reelsTagging').mockReturnValue(true);
    let t = 0;
    const clips = Array.from({ length: 60 }, (_, i) => ({ videoId: `v${String(i).padStart(10, '0')}`, title: 't' }));
    const fetchImpl = async (url, req) => ({ ok: true, json: async () => ({ usage: {}, content: [{ type: 'tool_use',
      input: { results: JSON.parse(JSON.parse(req.body).messages[0].content).map((c) => ({ id: c.id, interests: ['food'], familySafe: true, english: true, aboutCity: null, places: [] })) } }] }) });
    const out = await tagClips(clips, { fetchImpl, untilMs: 2, clock: () => t++ });
    expect(out.stoppedEarly).toBe(true);
    expect(out.byId.size).toBe(50);
    spy.mockRestore();
  });
});
