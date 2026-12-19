const { nameInitials, buildVenueSearchTokens, buildSearchTokens, queryTokens, hasAllTokens, anchorToken } = require('../searchTokens');

describe('venue initials (Wes, 2026-12-19: "Usps" never found United States Postal Service)', () => {
  test('initials with and without the small words', () => {
    expect(nameInitials('United States Postal Service')).toEqual(['usps']);
    expect(nameInitials('Bank of America')).toEqual(['boa']); // all words give "boa" too, so one entry
    expect(nameInitials('The Home Depot')).toEqual(['thd']);
    expect(nameInitials('Home Depot')).toEqual([]);           // two letters: too short
    expect(nameInitials('Starbucks')).toEqual([]);
    expect(nameInitials("Harris Teeter's Market Place")).toEqual(['htmp']);
  });

  test('a venue named United States Postal Service is found by usps, usp and its words', () => {
    const stored = buildVenueSearchTokens('United States Postal Service');
    for (const q of ['usps', 'Usps', 'united states', 'postal']) {
      const tokens = queryTokens(q);
      expect(stored).toContain(anchorToken(tokens));
      expect(hasAllTokens(stored, tokens)).toBe(true);
    }
    // Part of the initials is not a token: "tea" would find every T-E-A… place
    expect(stored).not.toContain('usp');
  });

  test('people and other texts keep plain tokens', () => {
    expect(buildSearchTokens('United States Postal Service')).not.toContain('usps');
  });
});
