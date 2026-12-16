// Reels clips get their place (Wes, 2026-12-15: "why doesn't this video of
// the place topsail steamer show up as a button to save the place?").
jest.mock('../../../config/firebase', () => ({ getFirestore: () => ({}), getMessaging: () => ({}), FieldValue: {}, admin: { firestore: { FieldValue: {} } } }));
const { nameVariants, digitsForNumberWords, sameName, linkFor } = require('../reelVenueLinker');

describe('names', () => {
  test('spelled numbers become digits', () => {
    expect(digitsForNumberWords('One Sixty Cocktails & Kitchen')).toBe('160 Cocktails & Kitchen');
    expect(digitsForNumberWords('Twenty One Taps')).toBe('21 Taps');
    expect(digitsForNumberWords('Topsail Steamer')).toBe('Topsail Steamer');
  });

  test('the variants cover &/and and a leading The', () => {
    const v = nameVariants('The One Sixty Cocktails & Kitchen');
    expect(v).toEqual(expect.arrayContaining(['160 Cocktails and Kitchen', 'One Sixty Cocktails & Kitchen']));
  });

  test('"One Sixty" is 160, and a different place is not the same', () => {
    expect(sameName('One Sixty Cocktails & Kitchen', '160 Cocktails and Kitchen')).toBe(true);
    expect(sameName('Topsail Steamer', 'Topsail Steamer')).toBe(true);
    expect(sameName('Topsail Steamer', 'Sixty Vines')).toBe(false);
  });
});

describe('linkFor', () => {
  const CLT = { lat: 35.2271, lng: -80.8431 };
  const clip = { placeMentions: [{ name: 'Topsail Steamer' }], metro: 'charlotte|NC', location: CLT };
  const venues = {};
  const fakeDb = (ours = []) => ({
    collection: (name) => ({
      where: () => ({ limit: () => ({ get: async () => ({ docs: name === 'globalPlaces' ? ours : [] }) }) }),
      doc: (id) => ({ get: async () => ({ exists: !!venues[id], data: () => venues[id] }) })
    })
  });
  const at = (lat, lng) => ({ type: 'Point', coordinates: [lng, lat] });

  test('our venue in the city wins, with no lookups', async () => {
    const searchVenues = jest.fn();
    const ours = [{ id: 'gp1', data: () => ({ name: 'Topsail Steamer', cityKey: 'charlotte|NC', location: at(35.2, -80.8) }) }];
    const link = await linkFor({ db: fakeDb(ours), searchVenues, sleep: async () => {} }, clip);
    expect(link).toMatchObject({ globalPlaceId: 'gp1', placeName: 'Topsail Steamer', how: 'ours' });
    expect(searchVenues).not.toHaveBeenCalled();
  });

  test('found on the map and confirmed by Google: the venue is made and linked', async () => {
    venues.gpNew = { name: 'Topsail Steamer', location: at(35.21, -80.86) };
    const d = {
      db: fakeDb([]),
      sleep: async () => {},
      searchVenues: async () => [{ name: 'Topsail Steamer', address: '1 Main St, Charlotte', location: at(35.21, -80.86), category: 'restaurant' }],
      enrichSaveFromGoogle: async (p) => { p.googlePlaceId = 'G1'; return true; },
      lookupVenue: jest.fn(async () => ({ globalPlaceId: 'gpNew', created: true }))
    };
    const link = await linkFor(d, clip);
    expect(link).toMatchObject({ globalPlaceId: 'gpNew', how: 'map' });
    expect(d.lookupVenue).toHaveBeenCalledWith(expect.objectContaining({ googlePlaceId: 'G1', name: 'Topsail Steamer' }));
  });

  test('nothing Google can confirm, or a namesake far away: no venue is invented', async () => {
    const base = { db: fakeDb([]), sleep: async () => {}, lookupVenue: jest.fn() };
    const unconfirmed = await linkFor({ ...base, findListingInCity: async () => null,
      searchVenues: async () => [{ name: 'Topsail Steamer', address: 'x', location: at(35.21, -80.86), category: 'restaurant' }],
      enrichSaveFromGoogle: async () => false }, clip);
    expect(unconfirmed).toBeNull();
    const far = await linkFor({ ...base, findListingInCity: async () => null,
      searchVenues: async () => [{ name: 'Topsail Steamer', address: 'Topsail Beach', location: at(34.37, -77.63), category: 'restaurant' }],
      enrichSaveFromGoogle: async (p) => { p.googlePlaceId = 'G2'; } }, clip);
    expect(far).toBeNull();
    expect(base.lookupVenue).not.toHaveBeenCalled();
  });

  test('not on OpenStreetMap: Google\'s listing in the city is the place', async () => {
    venues.gpG = { name: 'Topsail Steamer', location: at(35.22, -80.84) };
    const d = {
      db: fakeDb([]), sleep: async () => {},
      searchVenues: async () => [],
      findListingInCity: jest.fn(async () => ({ googlePlaceId: 'G9', name: 'Topsail Steamer', address: '2 Elm St, Charlotte, NC', lat: 35.22, lng: -80.84 })),
      enrichSaveFromGoogle: async () => true,
      lookupVenue: jest.fn(async () => ({ globalPlaceId: 'gpG', created: true }))
    };
    const link = await linkFor(d, clip);
    expect(d.findListingInCity).toHaveBeenCalledWith('Topsail Steamer', clip.location, { cityName: 'Charlotte, NC' });
    expect(d.lookupVenue).toHaveBeenCalledWith(expect.objectContaining({ googlePlaceId: 'G9' }));
    expect(link).toMatchObject({ globalPlaceId: 'gpG', how: 'map' });
  });
});
