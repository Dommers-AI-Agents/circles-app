// Reels for You import (2026-12-15): parsing, tonight's plan, the import with
// a fake YouTube, the catalog, the recheck's quality blend, tagging off.
const { FakeFirestore } = require('../../../__fixtures__/fakeFirestore');

const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../../config/firebase', () => ({ getFirestore: () => mockDb }));

const { parseIsoDuration, eligibility, youtubeQuality } = require('../reelClipParser');
const { planSearches, rotate, publishedAfterFor } = require('../reelIngestPlan');
const { ingest } = require('../reelIngestService');
const { catalogEntry, selectForCatalog, loadCatalog, resetCatalogCache } = require('../reelCatalog');
const { blendedQuality } = require('../reelRecheckService');
const { QuotaLedger } = require('../youtubeDataApi');
const { cleanInterests, interestForPlaceCategory, INTEREST_IDS } = require('../../../config/reelInterests');

const video = (id, over = {}) => ({
  id,
  snippet: { title: `Clip ${id}`, description: 'A latte at Not Just Coffee', channelId: `ch-${id}`, channelTitle: 'Coffee TV',
    publishedAt: '2026-11-01T00:00:00Z', liveBroadcastContent: 'none', ...(over.snippet || {}) },
  contentDetails: { duration: 'PT32S', ...(over.contentDetails || {}) },
  status: { privacyStatus: 'public', embeddable: true, uploadStatus: 'processed', ...(over.status || {}) },
  statistics: { viewCount: '120000', likeCount: '6000' }
});

function fakeYouTube({ results, videos, budget = 100000 }) {
  const ledger = new QuotaLedger(budget);
  return {
    ledger,
    searches: [],
    async searchVideoIds(query) { ledger.spend(100); this.searches.push(query); return results[query] || results['*'] || []; },
    async listVideos(ids) { ledger.spend(Math.ceil(ids.length / 50)); return ids.map((id) => videos[id]).filter(Boolean); }
  };
}

beforeEach(() => {
  mockDb.collections.clear();
  resetCatalogCache();
});

describe('clip parsing', () => {
  test('ISO durations', () => {
    expect(parseIsoDuration('PT32S')).toBe(32);
    expect(parseIsoDuration('PT1M5S')).toBe(65);
    expect(parseIsoDuration('P0D')).toBe(0);
    expect(parseIsoDuration('nope')).toBeNull();
  });
  test('only public, embeddable, 5–90 s, not age-restricted, not live, playable in the US', () => {
    expect(eligibility(video('a')).ok).toBe(true);
    expect(eligibility(video('b', { status: { embeddable: false } })).reason).toBe('not_embeddable');
    expect(eligibility(video('c', { contentDetails: { duration: 'PT3M' } })).reason).toBe('length');
    expect(eligibility(video('d', { contentDetails: { contentRating: { ytRating: 'ytAgeRestricted' } } })).reason).toBe('age_restricted');
    expect(eligibility(video('e', { snippet: { liveBroadcastContent: 'live' } })).reason).toBe('live');
    expect(eligibility(video('f', { contentDetails: { regionRestriction: { blocked: ['US'] } } })).reason).toBe('region');
    expect(eligibility(video('g', { status: { privacyStatus: 'unlisted' } })).reason).toBe('not_public');
  });
  test('quality: likes and reach, smoothed so a tiny clip can’t top the list', () => {
    expect(youtubeQuality({ views: 1000000, likes: 60000 })).toBeGreaterThan(0.95);
    expect(youtubeQuality({ views: 3, likes: 1 })).toBeLessThan(0.3);
  });
});

describe('interests', () => {
  test('14, with place categories mapped and junk dropped', () => {
    expect(INTEREST_IDS).toHaveLength(14);
    expect(interestForPlaceCategory('cafe')).toBe('coffee');
    expect(interestForPlaceCategory('bar')).toBe('bars');
    expect(interestForPlaceCategory('finance')).toBeNull();
    expect(cleanInterests(['pets', 'nope', 'coffee', 'coffee'])).toEqual(['coffee', 'pets']);
  });
});

describe("tonight's searches", () => {
  const metros = [{ cityKey: 'charlotte|NC', city: 'Charlotte' }, { cityKey: 'phoenix|AZ', city: 'Phoenix' }];
  test('half local (in a city), half general, interleaved, within budget', () => {
    const plan = planSearches({ metros, day: 3, maxSearches: 10 });
    expect(plan).toHaveLength(10);
    expect(plan.filter((s) => s.metro)).toHaveLength(5);
    expect(plan[0].metro).not.toBeNull();
    expect(plan[1].metro).toBeNull();
    expect(plan.find((s) => s.metro).query).toMatch(/ (Charlotte|Phoenix)$/);
    expect(plan.some((s) => !s.metro && s.interestId === 'local')).toBe(false);
  });
  test('no cities known: all general', () => {
    expect(planSearches({ metros: [], day: 0, maxSearches: 6 }).every((s) => !s.metro)).toBe(true);
  });
  test('rotates by day and wraps', () => {
    expect(rotate([1, 2, 3, 4, 5], 1, 2)).toEqual([3, 4]);
    expect(rotate([1, 2, 3], 1, 2)).toEqual([3, 1]);
    expect(planSearches({ metros, day: 1, maxSearches: 4 })).not.toEqual(planSearches({ metros, day: 2, maxSearches: 4 }));
  });
  test('local clips may be older than general ones', () => {
    const now = new Date('2026-12-15T00:00:00Z');
    expect(publishedAfterFor({ metro: 'charlotte|NC' }, now) < publishedAfterFor({ metro: null }, now)).toBe(true);
  });
});

describe('the import', () => {
  function seedCity() {
    mockDb.collection('circleLocationSummaries').doc('c1').set({ cityCounts: { 'charlotte|NC': 5 }, cityMeta: { 'charlotte|NC': { city: 'Charlotte' } } });
    mockDb.collection('globalPlaces').doc('gp-njc').set({ name: 'Not Just Coffee', cityKey: 'charlotte|NC', category: 'cafe',
      searchTokens: ['not', 'just', 'coffee'], location: { coordinates: [-80.85, 35.22] } });
  }

  test('adds eligible new clips, tags them, links a named place, rebuilds the catalog', async () => {
    seedCity();
    await mockDb.collection('reelClips').doc('old').set({ status: 'active', title: 'Old', interests: ['coffee'], quality: 0.2 });
    const yt = fakeYouTube({ results: { '*': ['old', 'new1', 'new2', 'long'] },
      videos: { new1: video('new1'), new2: video('new2'), long: video('long', { contentDetails: { duration: 'PT5M' } }) } });
    const tagger = async (clips) => ({ costCents: 1.2, byId: new Map(clips.map((c) => [c.videoId,
      { interests: ['coffee'], familySafe: true, english: true, aboutCity: null, places: c.videoId === 'new1' ? [{ name: 'Not Just Coffee', city: 'Charlotte' }] : [] }])) });
    const report = await ingest({ maxSearches: 2, youtube: yt, tagger, now: new Date('2026-12-15T00:00:00Z') });
    expect(report.alreadyHad).toBe(1);
    expect(report.eligible).toBe(2);
    expect(report.skipped.length).toBe(1);
    expect(report.added).toBe(2);
    expect(report.placesLinked).toBe(1);
    const one = (await mockDb.collection('reelClips').doc('new1').get()).data();
    expect(one).toMatchObject({ globalPlaceId: 'gp-njc', placeName: 'Not Just Coffee', locationKind: 'venue', familySafe: true, status: 'active' });
    expect(one.interests).toEqual(expect.arrayContaining(['coffee', 'local']));
    expect(one.location).toEqual({ lat: 35.22, lng: -80.85 });
    const catalog = await loadCatalog();
    expect(catalog.map((c) => c.id).sort()).toEqual(['new1', 'new2', 'old']);
  });

  test('a dry run writes nothing', async () => {
    seedCity();
    const yt = fakeYouTube({ results: { '*': ['n1'] }, videos: { n1: video('n1') } });
    const report = await ingest({ dryRun: true, maxSearches: 2, youtube: yt, tagger: async () => ({ byId: new Map(), costCents: 0 }) });
    expect(report.added).toBe(1);
    expect((await mockDb.collection('reelClips').doc('n1').get()).exists).toBe(false);
  });

  test('tagging off: the clip keeps the interest it was searched for and is not marked family-friendly', async () => {
    seedCity();
    const yt = fakeYouTube({ results: { '*': ['n2'] }, videos: { n2: video('n2') } });
    await ingest({ maxSearches: 1, youtube: yt, tagger: async () => ({ byId: new Map(), costCents: 0 }) });
    const clip = (await mockDb.collection('reelClips').doc('n2').get()).data();
    expect(clip.tagSource).toBe('search');
    expect(clip.familySafe).toBe(false);
    expect(clip.interests.length).toBeGreaterThan(0);
  });

  test('stops at the quota budget instead of failing', async () => {
    seedCity();
    const yt = fakeYouTube({ results: { '*': [] }, videos: {}, budget: 250 });
    const report = await ingest({ maxSearches: 10, youtube: yt, tagger: async () => ({ byId: new Map(), costCents: 0 }) });
    expect(report.searches).toBe(2);
  });
});

describe('what counts as local (2026-12-15 dry run: "Charlotte" found Charlotte de Witte)', () => {
  const { aboutMetro } = require('../reelIngestService');
  const charlotte = { city: 'Charlotte', stateCode: 'NC' };
  test("only Claude's city, matching the searched one", () => {
    expect(aboutMetro('Charlotte, NC', charlotte)).toBe(true);
    expect(aboutMetro('charlotte', charlotte)).toBe(true);
    expect(aboutMetro('Charlotte, MI', charlotte)).toBe(false);
    expect(aboutMetro('Brooklyn, NY', charlotte)).toBe(false);
    expect(aboutMetro(null, charlotte)).toBe(false);
  });

  test('a clip found by a city search but about somewhere else is not local and has no location; non-English is dropped', async () => {
    mockDb.collection('circleLocationSummaries').doc('c1').set({ cityCounts: { 'charlotte|NC': 5 }, cityMeta: { 'charlotte|NC': { city: 'Charlotte' } } });
    mockDb.collection('globalPlaces').doc('gp').set({ name: 'X', cityKey: 'charlotte|NC', location: { coordinates: [-80.8, 35.2] } });
    const yt = fakeYouTube({ results: { '*': ['nyc', 'clt', 'es'] }, videos: { nyc: video('nyc'), clt: video('clt'), es: video('es') } });
    const tagger = async () => ({ costCents: 0, byId: new Map([
      ['nyc', { interests: ['food'], familySafe: true, english: true, aboutCity: 'Brooklyn, NY', places: [] }],
      ['clt', { interests: ['food'], familySafe: true, english: true, aboutCity: 'Charlotte, NC', places: [] }],
      ['es', { interests: ['coffee'], familySafe: true, english: false, aboutCity: null, places: [] }]]) });
    const report = await ingest({ maxSearches: 1, youtube: yt, tagger, now: new Date('2026-12-15T00:00:00Z') });
    expect(report.skipped.not_english).toBe(1);
    const nyc = (await mockDb.collection('reelClips').doc('nyc').get()).data();
    const clt = (await mockDb.collection('reelClips').doc('clt').get()).data();
    expect(nyc.location).toBeNull();
    expect(nyc.interests).not.toContain('local');
    expect(clt.interests).toContain('local');
    expect(clt.locationKind).toBe('city');
  });
});

describe('catalog and quality', () => {
  test('compact entries, best first', () => {
    const e = catalogEntry('x', { title: 'T', channelTitle: 'C', channelId: 'ci', durationSec: 30, interests: ['pets'], familySafe: true,
      quality: 0.5, publishedAt: '2026-01-01', location: { lat: 1, lng: 2 }, globalPlaceId: 'g', placeName: 'P' });
    expect(e).toMatchObject({ id: 'x', i: ['pets'], f: true, la: 1, lo: 2, g: 'g', gn: 'P' });
    expect(selectForCatalog([{ q: 0.2, p: 'a' }, { q: 0.9, p: 'b' }, { q: 0.2, p: 'c' }]).map((x) => x.p)).toEqual(['b', 'c', 'a']);
  });
  test('our completion rate weighs in once enough people saw a clip', () => {
    expect(blendedQuality(0.5, { impressions: 5, completes: 5 })).toBe(0.5);
    expect(blendedQuality(0.5, { impressions: 200, completes: 180, skips: 0 })).toBeGreaterThan(0.7);
    expect(blendedQuality(0.5, { impressions: 200, completes: 0, skips: 190 })).toBeLessThan(0.3);
  });
});
