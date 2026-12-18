// Security audit 2026-10-01: the allowlists that decide what one person's
// data looks like when it is served to someone else.
// publicVenueFields reads the photo rule (placePhotoService), which loads Firestore
jest.mock('../../config/firebase', () => ({ getFirestore: () => ({ collection: () => ({}) }) }));

const {
  publicUserSummary,
  visibleLocation,
  matchesUserSearch,
  searchRelevanceRank,
  publicCircleFields,
  isPubliclyViewableMoment,
  coarseDistanceKm
} = require('../publicProjection');

describe('publicUserSummary', () => {
  test('name and photo only — never email or phone', () => {
    const card = publicUserSummary({
      id: 'u1', displayName: 'Sal', profilePicture: 'p.jpg',
      email: 'sal@example.com', phoneNumber: '+15555550100', deviceTokens: ['t']
    });
    expect(card).toEqual({ id: 'u1', displayName: 'Sal', profilePicture: 'p.jpg' });
  });

  test('falls back to Unknown User', () => {
    expect(publicUserSummary({ id: 'u1' }).displayName).toBe('Unknown User');
  });
});

describe('visibleLocation', () => {
  test('hidden when "Show my city" is off, shown otherwise', () => {
    expect(visibleLocation({ location: 'Charlotte', preferences: { showLocation: false } })).toBeNull();
    expect(visibleLocation({ location: 'Charlotte', preferences: { showLocation: true } })).toBe('Charlotte');
    expect(visibleLocation({ location: 'Charlotte' })).toBe('Charlotte');
  });
});

describe('matchesUserSearch', () => {
  const user = {
    displayName: 'William Smith', firstName: 'William', lastName: 'Smith',
    email: 'wsecret@example.com', phoneNumber: '(704) 555-0199'
  };

  test('matches name substrings', () => {
    expect(matchesUserSearch(user, 'mith')).toBe(true);
    expect(matchesUserSearch(user, 'will')).toBe(true);
  });

  test('never matches on email or phone (no lookup oracle)', () => {
    expect(matchesUserSearch(user, 'wsecret')).toBe(false);
    expect(matchesUserSearch(user, 'example.com')).toBe(false);
    expect(matchesUserSearch(user, '5550199')).toBe(false);
    expect(matchesUserSearch(user, '704')).toBe(false);
  });

  test('empty term or user matches nothing', () => {
    expect(matchesUserSearch(user, '')).toBe(false);
    expect(matchesUserSearch(null, 'will')).toBe(false);
  });
});

describe('searchRelevanceRank', () => {
  test('exact < prefix < word prefix < substring', () => {
    expect(searchRelevanceRank({ displayName: 'Sal' }, 'sal')).toBe(0);
    expect(searchRelevanceRank({ displayName: 'Sally' }, 'sal')).toBe(1);
    expect(searchRelevanceRank({ displayName: 'Ann Salter' }, 'sal')).toBe(2);
    expect(searchRelevanceRank({ displayName: 'Rosalind' }, 'sal')).toBe(3);
  });
});

describe('publicCircleFields', () => {
  test('drops guest lists, editors, followers, likes and the place id list', () => {
    const out = publicCircleFields({
      _id: 'c1', id: 'c1', name: 'Tacos', owner: 'u1', privacy: 'public', category: 'food',
      createdAt: '2026-01-01', updatedAt: '2026-01-02', placesCount: 3,
      sharedWith: ['invitee@example.com'], editors: ['u2'], followers: ['u3'],
      likes: ['u4'], places: ['p1'], shareSettings: { x: 1 }, activeShares: ['s1']
    });
    expect(out).toEqual({
      _id: 'c1', id: 'c1', name: 'Tacos', owner: 'u1', privacy: 'public', category: 'food',
      createdAt: '2026-01-01', updatedAt: '2026-01-02', placesCount: 3
    });
  });
});

describe('isPubliclyViewableMoment', () => {
  const base = { visibility: 'public', uploadStatus: 'ready', deletedAt: null };

  test('public, live, un-moderated → viewable', () => {
    expect(isPubliclyViewableMoment(base)).toBe(true);
  });

  test.each([
    ['private', { visibility: 'private' }],
    ['network', { visibility: 'network' }],
    ['followers', { visibility: 'followers' }],
    ['inner circle', { visibility: 'innerCircle' }],
    ['no visibility at all', { visibility: undefined }],
    ['under review', { moderationStatus: 'under_review' }],
    ['removed', { moderationStatus: 'removed' }],
    ['deleted', { deletedAt: '2026-09-01' }],
    ['still uploading', { uploadStatus: 'pending' }]
  ])('%s → not viewable', (_label, over) => {
    expect(isPubliclyViewableMoment({ ...base, ...over })).toBe(false);
  });

  test('missing moment → not viewable', () => {
    expect(isPubliclyViewableMoment(null)).toBe(false);
  });
});

describe('coarseDistanceKm', () => {
  test.each([
    [0, 0.5], [0.04, 0.5], [0.99, 0.5],
    [1, 5], [4.2, 5], [5, 5],
    [5.1, 25], [24.9, 25], [25, 25],
    [25.1, 100], [150, 100]
  ])('%p km → %p', (km, bucket) => {
    expect(coarseDistanceKm(km)).toBe(bucket);
  });

  test('anything under 1 km stays under 1 (the app labels it "Near you")', () => {
    expect(coarseDistanceKm(0.3)).toBeLessThan(1);
  });

  test('garbage → null', () => {
    expect(coarseDistanceKm(NaN)).toBeNull();
    expect(coarseDistanceKm(-1)).toBeNull();
    expect(coarseDistanceKm(undefined)).toBeNull();
  });
});

// Security audit 2026-12-18
describe('a save handed to someone else', () => {
  const { publicVenueFields, withoutPersonalSaveFields } = require('../publicProjection');
  const save = {
    _id: 'p1', id: 'p1', globalPlaceId: 'g1', name: 'Canopy', address: '1 Main St', category: 'restaurant',
    location: { type: 'Point', coordinates: [-80.8, 35.2] }, addedBy: 'sal', privacy: 'private',
    createdAt: '2026-01-01', updatedAt: '2026-01-02', circleId: 'c1',
    privateNotes: 'door code 4411', publicNotes: 'ask for Jo', tags: ['date night'], sharedWith: ['ann'],
    audienceListId: 'l1', userRating: 9, ratingHistory: [{ rating: 9 }], likes: ['bo'],
    photos: ['https://x/a.jpg', { url: 'https://x/b.jpg', private: true, uploadedBy: 'sal' }]
  };

  test('a suggestion card is the venue: what the iPhone decodes, nothing the saver wrote', () => {
    const card = publicVenueFields(save);
    for (const key of ['_id', 'name', 'address', 'category', 'addedBy', 'privacy', 'createdAt', 'updatedAt']) {
      expect(card[key]).toBe(save[key]);
    }
    for (const key of ['privateNotes', 'publicNotes', 'tags', 'sharedWith', 'audienceListId', 'userRating', 'ratingHistory', 'likes', 'circleId']) {
      expect(card).not.toHaveProperty(key);
    }
    expect(card.photos).toEqual(['https://x/a.jpg']);
    expect(publicVenueFields(null)).toBe(null);
  });

  test("copying someone else's place starts a clean save", () => {
    const copy = withoutPersonalSaveFields(save);
    for (const key of ['privateNotes', 'publicNotes', 'tags', 'sharedWith', 'privacy', 'audienceListId', 'userRating', 'ratingHistory']) {
      expect(copy).not.toHaveProperty(key);
    }
    expect(copy).toMatchObject({ name: 'Canopy', address: '1 Main St', globalPlaceId: 'g1' });
    expect(copy.photos).toEqual(['https://x/a.jpg']);
  });
});

describe("another person's user card", () => {
  const { publicUserCard } = require('../publicUserProjection');
  test('both ids, a blank email, and none of the private record', () => {
    const card = publicUserCard({
      displayName: 'Sal', profilePicture: 'p.jpg', bio: 'Coffee first', email: 'sal@example.com',
      phoneNumber: '+1704', fcmTokens: ['t'], blockedUsers: ['x'], following: ['y'], notificationPreferences: {},
      appleReceipt: 'blob', lastKnownLocation: { latitude: 1, longitude: 2 }
    }, { id: 'sal', viewerId: 'wes' });
    expect(card).toEqual({ _id: 'sal', id: 'sal', displayName: 'Sal', profilePicture: 'p.jpg', bio: 'Coffee first', email: '' });
    expect(publicUserCard(null)).toBe(null);
  });
});
