jest.mock('../../../config/firebase', () => ({ getFirestore: () => ({}), FieldValue: { increment: (n) => ({ inc: n }) } }));
const { normalize, summarize } = require('../searchReports');

describe('search reports (learning from misses, Wes 2026-12-19)', () => {
  test('cleans what the app sends; too short is ignored', () => {
    expect(normalize({ query: '  Usps ', counts: { own: 0, apple: 2, people: 1 }, tapped: 'apple', tappedName: 'US Post Office' }))
      .toEqual({ query: 'usps', counts: { own: 0, network: 0, catalog: 0, apple: 2, people: 1 }, places: 2, tapped: 'apple', tappedName: 'US Post Office' });
    expect(normalize({ query: 'a' })).toBeNull();
    expect(normalize({ query: 'pizza', tapped: 'bogus' }).tapped).toBe('none');
  });

  test("a search that ended on a person keeps no text (it's someone's name)", () => {
    expect(normalize({ query: 'Brittany', tapped: 'person', tappedName: 'Brittany R' })).toMatchObject({ query: '(a person)', tappedName: null });
  });

  test('lists: no places, nothing tapped, Apple only, most searched', () => {
    const rows = [
      { query: 'usps', searches: 3, noPlaces: 0, nothingTapped: 1, found: { apple: 4 }, tapped: { apple: 2, none: 1 } },
      { query: 'zzz', searches: 2, noPlaces: 2, nothingTapped: 2, found: {}, tapped: { none: 2 } },
      { query: 'pizza', searches: 9, noPlaces: 0, nothingTapped: 0, found: { own: 9, catalog: 20 }, tapped: { own: 9 } },
      { query: '(a person)', searches: 5, noPlaces: 5, nothingTapped: 0, found: {}, tapped: { person: 5 } }
    ];
    const s = summarize(rows);
    expect(s.totals).toEqual({ searches: 19, noPlaces: 7, nothingTapped: 3 });
    expect(s.noResults.map((q) => q.query)).toEqual(['zzz']);
    expect(s.notTapped.map((q) => q.query)).toEqual(['usps']);
    expect(s.appleOnly.map((q) => q.query)).toEqual(['usps']);
    expect(s.top.map((q) => q.query)).toEqual(['pizza', 'usps', 'zzz']);
  });
});
