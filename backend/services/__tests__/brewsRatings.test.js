// Brew Journal ratings: the Fav Score matches the app, who can see a rating,
// what a phone's entry is trusted with, and the barcode / label helpers.
jest.mock('../../utils/networkAccess', () => ({ getConnectedUserIds: jest.fn(), getInnerCircleGrantorLists: jest.fn() }));
jest.mock('../viewerContext', () => ({ followingOf: jest.fn() }));
jest.mock('../hiddenAccounts', () => ({ isHiddenAccount: () => false }));
const { favScore, normalizeRating, canSee } = require('../beer/brewsRatingsService');
const { normalizeUpc, cleanInput, fromOpenFoodFacts } = require('../beer/beerResolveService');
const { toDraft } = require('../beer/beerLabelReader');

describe('favScore (same numbers as FavWidgetsCore BeerScore)', () => {
  test('overall counts double; half-star steps; 1 → 20, 5 → 100', () => {
    expect(favScore({ overall: 5 })).toBe(100);
    expect(favScore({ overall: 1 })).toBe(20);
    expect(favScore({ look: 4, aroma: 4, taste: 5, feel: 4, overall: 5 })).toBe(90);
    expect(favScore({ overall: 4.3 })).toBe(90);
    expect(favScore({ look: 3 })).toBeNull();
  });
});

describe('normalizeRating', () => {
  const base = { userId: 'u', entryId: 'e-1234567', beerId: 'a'.repeat(20) };
  test('keeps only known aspects, clamps, defaults the audience', () => {
    const r = normalizeRating({ aspects: { overall: 9, look: 0, smell: 3 }, notes: '  Great  ', audience: 'everyone', createdAt: '2026-12-07T12:00:00Z' }, base);
    expect(r.aspects).toEqual({ overall: 5, look: 1 });
    expect(r.audience).toBe('followers');
    expect(r.notes).toBe('Great');
    expect(r.monthKey).toBe('2026-12');
    expect(r.audienceListId).toBeNull();
  });
  test('needs an overall', () => {
    expect(() => normalizeRating({ aspects: { look: 4 } }, base)).toThrow('overall');
  });
  test('a future date becomes now', () => {
    const r = normalizeRating({ aspects: { overall: 4 }, createdAt: '2099-01-01T00:00:00Z' }, base);
    expect(Date.parse(r.createdAt)).toBeLessThan(Date.now() + 1000);
  });
  test('a place keeps only its id, name and city', () => {
    const r = normalizeRating({ aspects: { overall: 4 }, place: { id: 'gp1', name: 'CBG', city: 'Charlotte', secret: 1 } }, base);
    expect(r.place).toEqual({ globalPlaceId: 'gp1', name: 'CBG', city: 'Charlotte' });
  });
});

describe('canSee', () => {
  const net = (over = {}) => ({ connections: new Set(['friend']), following: new Set(['idol']), lists: new Map([['friend', new Set(['L1'])]]), blocked: new Set(), ...over });
  const r = (userId, audience, extra = {}) => ({ userId, audience, ...extra });
  test('followers = people I follow or am connected to', () => {
    expect(canSee(r('idol', 'followers'), 'me', net())).toBe(true);
    expect(canSee(r('friend', 'followers'), 'me', net())).toBe(true);
    expect(canSee(r('stranger', 'followers'), 'me', net())).toBe(false);
  });
  test('connections only', () => {
    expect(canSee(r('idol', 'connections'), 'me', net())).toBe(false);
    expect(canSee(r('friend', 'connections'), 'me', net())).toBe(true);
  });
  test('Inner Circle, optionally one list', () => {
    expect(canSee(r('friend', 'innerCircle'), 'me', net())).toBe(true);
    expect(canSee(r('friend', 'innerCircle', { audienceListId: 'L2' }), 'me', net())).toBe(false);
    expect(canSee(r('friend', 'innerCircle'), 'me', net({ lists: new Map() }))).toBe(false);
  });
  test('private is mine only; blocks hide both ways; I always see mine', () => {
    expect(canSee(r('friend', 'private'), 'me', net())).toBe(false);
    expect(canSee(r('me', 'private'), 'me', net())).toBe(true);
    expect(canSee(r('friend', 'followers'), 'me', net({ blocked: new Set(['friend']) }))).toBe(false);
  });
});

describe('entry helpers', () => {
  test('barcodes: digits only, UPC-A stored as EAN-13', () => {
    expect(normalizeUpc('0 12345 67890 5')).toBe('0012345678905');
    expect(normalizeUpc('4006381333931')).toBe('4006381333931');
    expect(normalizeUpc('123')).toBeNull();
  });
  test('typed beer fields are cleaned', () => {
    expect(cleanInput({ name: ' Gaelic Ale ', abv: '5.55', ibu: 999 })).toEqual({ name: 'Gaelic Ale', brewery: null, style: null, abv: 5.6, ibu: null });
    expect(() => cleanInput({ name: '' })).toThrow();
  });
  test('Open Food Facts: beers only', () => {
    expect(fromOpenFoodFacts({ product_name: 'Hazy Little Thing', brands: 'Sierra Nevada, Inc', categories_tags: ['en:beverages', 'en:beers'], nutriments: { alcohol_value: 6.7 } }))
      .toEqual({ name: 'Hazy Little Thing', brewery: 'Sierra Nevada', style: null, abv: 6.7, ibu: null });
    expect(fromOpenFoodFacts({ product_name: 'Cola', categories_tags: ['en:sodas'], nutriments: {} })).toBeNull();
    expect(fromOpenFoodFacts(null)).toBeNull();
  });
  test('label draft', () => {
    expect(toDraft({ name: 'Juicy Bits', brewery: 'WeldWerks', abv: 'x', unsure: 1 })).toEqual({ name: 'Juicy Bits', brewery: 'WeldWerks', style: null, abv: null, unsure: true });
  });
});
