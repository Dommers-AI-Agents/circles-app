// The Locals search: Ticketmaster's keyword search only matches whole words,
// so a half-typed last word is finished from its suggest endpoint (Wes,
// 2026-12-09: "panth" found nothing, "panthers" found the game).
const mockCalls = [];
let mockAnswers = {};
jest.mock('../localEvents/cache', () => ({
  cached: async (key, opts, fn) => fn(),
  fetchJson: async (url) => {
    mockCalls.push(url);
    const u = new URL(url);
    const kind = u.pathname.endsWith('suggest.json') ? 'suggest' : 'events';
    // The real suggest endpoint answers 400 (→ null) to a size parameter
    if (kind === 'suggest' && u.searchParams.has('size')) return null;
    const k = `${kind}:${u.searchParams.get('keyword')}:${u.searchParams.has('latlong') ? 'near' : 'any'}`;
    return mockAnswers[k] ?? { _embedded: { events: [] } };
  }
}));
const { completeQuery, searchEvents } = require('../localEvents/ticketmaster');

const event = (id, name) => ({ id, name, url: `https://tm/${id}`, dates: { start: { localDate: '2026-12-13', localTime: '13:00:00' } },
  _embedded: { venues: [{ name: 'Bank of America Stadium', location: { latitude: '35.22', longitude: '-80.85' } }] } });

describe('completeQuery', () => {
  const suggest = { _embedded: {
    attractions: [{ name: 'Carolina Panthers' }, { name: 'Florida Panthers' }, { name: 'Steel Panther' }],
    events: [{ name: 'Carolina Panthers v New Orleans Saints' }]
  } };
  test('finishes the last word with the most common completion', () => {
    expect(completeQuery('panth', suggest)).toBe('panthers');
    expect(completeQuery('carolina panth', suggest)).toBe('carolina panthers');
    expect(completeQuery('Panth', suggest)).toBe('panthers');
  });
  test('nothing to finish', () => {
    expect(completeQuery('panthers', suggest)).toBeNull();
    expect(completeQuery('zz', suggest)).toBeNull();
    expect(completeQuery('p', suggest)).toBeNull();
    expect(completeQuery('panth', null)).toBeNull();
  });
});

describe('searchEvents', () => {
  beforeEach(() => { mockCalls.length = 0; mockAnswers = {}; });
  const now = new Date('2026-12-09T14:00:00Z');

  test('a half word is finished and searched again', async () => {
    mockAnswers['suggest:panth:near'] = { _embedded: { attractions: [{ name: 'Carolina Panthers' }] } };
    mockAnswers['events:panthers:near'] = { _embedded: { events: [event('1', 'Carolina Panthers v New Orleans Saints')] } };
    const out = await searchEvents('panth', 35.22, -80.84, { now, apiKey: 'k' });
    expect(out.events.map((e) => e.name)).toEqual(['Carolina Panthers v New Orleans Saints']);
    expect(out).toMatchObject({ nearby: true, completedQuery: 'panthers' });
  });

  test('a whole word that matches never mockCalls suggest', async () => {
    mockAnswers['events:panthers:near'] = { _embedded: { events: [event('1', 'Carolina Panthers v Saints')] } };
    await searchEvents('panthers', 35.22, -80.84, { now, apiKey: 'k' });
    expect(mockCalls.some((u) => u.includes('suggest'))).toBe(false);
  });

  test('nothing anywhere stays nothing', async () => {
    const out = await searchEvents('qqqq', 35.22, -80.84, { now, apiKey: 'k' });
    expect(out.events).toEqual([]);
  });
});
