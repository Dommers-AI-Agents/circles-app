// Suggested circle categories (2026-12-07): a hint on Edit Circle, never written.
const { suggestCircleCategory } = require('../circleCategorySuggestion');

const at = (lat, lng) => ({ type: 'Point', coordinates: [lng, lat] });
const CLT = at(35.2271, -80.8431);
const FORT_MILL = at(35.0074, -80.9451);   // ~26 km: still local
const PHOENIX = at(33.4484, -112.074);
const p = (category, location = CLT) => ({ category, location });

describe('suggestCircleCategory', () => {
  test('fewer than three places: no suggestion', () => {
    expect(suggestCircleCategory([p('restaurant'), p('cafe')])).toBeNull();
    expect(suggestCircleCategory(null)).toBeNull();
  });
  test('a strong food majority (restaurants, cafes, bars) → food', () => {
    const s = suggestCircleCategory([...Array(9)].map(() => p('restaurant')).concat([p('entertainment')]), 'Uptown');
    expect(s).toMatchObject({ category: 'food', reason: 'majority', share: 0.9, placeCount: 10 });
  });
  test('services, shopping, healthcare, entertainment groups', () => {
    expect(suggestCircleCategory([p('service'), p('service'), p('service'), p('service'), p('healthcare')]).category).toBe('services');
    expect(suggestCircleCategory([p('retail'), p('retail'), p('retail')]).category).toBe('shopping');
    expect(suggestCircleCategory([p('healthcare'), p('healthcare'), p('healthcare')]).category).toBe('healthcare');
    expect(suggestCircleCategory([p('attraction'), p('entertainment'), p('entertainment')]).category).toBe('entertainment');
  });
  test('a mixed circle has no one-word answer', () => {
    expect(suggestCircleCategory([p('restaurant'), p('restaurant'), p('retail'), p('outdoor'), p('fitness')])).toBeNull();
  });
  test('a trip name → travel, whatever is in it', () => {
    expect(suggestCircleCategory([p('restaurant'), p('restaurant'), p('restaurant')], 'Rhode Island Trip')).toMatchObject({ category: 'travel', reason: 'name' });
    expect(suggestCircleCategory([p('cafe'), p('cafe'), p('cafe')], 'NC->NJ drive stops').category).toBe('travel');
    expect(suggestCircleCategory([p('cafe'), p('cafe'), p('cafe')], 'Tripadvisor picks').category).toBe('food');
  });
  test('far apart with a hotel or transport stop → travel; spread alone is not a trip', () => {
    expect(suggestCircleCategory([p('restaurant'), p('outdoor', PHOENIX), p('hotel', PHOENIX), p('retail')])).toMatchObject({ category: 'travel', reason: 'spread' });
    expect(suggestCircleCategory([p('service'), p('fitness', PHOENIX), p('outdoor'), p('retail')])).toBeNull();
  });
  test('Charlotte and Fort Mill are one area, not a trip', () => {
    expect(suggestCircleCategory([p('hotel'), p('outdoor', FORT_MILL), p('retail'), p('fitness')])).toBeNull();
  });
  test('imports and app-made circles get none; starter circles do', () => {
    const { isOwnCuration } = require('../circleCategorySuggestion');
    expect(isOwnCuration({ name: 'Google Imports', isImportCircle: true, importSource: 'google_maps' })).toBe(false);
    expect(isOwnCuration({ name: 'Check-in Places', isCheckInCircle: true })).toBe(false);
    expect(isOwnCuration({ name: 'Places I Follow', systemKind: 'followedPlaces' })).toBe(false);
    expect(isOwnCuration({ name: 'Want to Try', systemKind: 'wantToTry' })).toBe(true);
    expect(isOwnCuration({ name: 'Uptown' })).toBe(true);
  });
  test('plain {lat,lng} locations work too', () => {
    expect(suggestCircleCategory([p('hotel', { latitude: 35.2, longitude: -80.8 }), p('outdoor', { lat: 33.4, lng: -112 }), p('fitness')]).category).toBe('travel');
  });
});
