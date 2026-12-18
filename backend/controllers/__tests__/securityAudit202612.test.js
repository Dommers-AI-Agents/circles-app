// Security audit 2026-12-18: each test pins one fix against the in-memory
// Firestore. The rules themselves are table-tested next to their services
// (circleAccess, publicProjection, interactionAccess, chatMediaService,
// utils/storageBucket); these check the handlers ask them.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  admin: { firestore: { FieldPath: { documentId: () => '__name__' }, FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue } },
  getFirestore: () => mockDb,
  getMessaging: () => ({}),
  getStorage: () => ({ bucket: () => ({}) }),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));
jest.mock('../../services/notificationService', () => ({
  notifyDirectedSuggestion: jest.fn(async () => {}),
  notifyNewSuggestion: jest.fn(async () => {}),
  sendToUserWithRecord: jest.fn(async () => {}),
  sendToUser: jest.fn(async () => {})
}));
jest.mock('../../services/sseService', () => ({ notifyUser: jest.fn(), sendEvent: jest.fn() }));
jest.mock('../../services/userStatsCache', () => ({ getPlaceCountMap: jest.fn(async () => new Map()) }));
jest.mock('../../services/emailService', () => ({ sendEmail: jest.fn(async () => {}) }));
jest.mock('../../services/adminAlerts', () => ({ alertAdmin: jest.fn(async () => true) }));
jest.mock('../../services/backgroundAggregationService', () => ({}));
jest.mock('../../services/cacheInvalidationService', () => ({}));
jest.mock('../../services/activityFeedService', () => ({ fetchActivitiesByActors: jest.fn(async () => []) }));
jest.mock('../../services/piggyBankService', () => ({ credit: jest.fn(async () => null) }));
jest.mock('../../services/placeLookup', () => ({
  fetchVenuesById: jest.fn(async () => new Map()),
  fetchVenuesForSaves: jest.fn(async () => new Map()),
  withCurrentPlace: (card) => card,
  withCurrentMomentPlaces: jest.fn(async (rows) => rows)
}));
jest.mock('../../utils/networkAccess', () => ({
  ...jest.requireActual('../../utils/networkAccess'),
  getInnerCircleGrantorLists: jest.fn(async () => new Map())
}));
jest.mock('../../services/globalPlaceResolver', () => ({
  findCanonicalByNameAndLocation: jest.fn(async () => null),
  createGlobalPlaceFromDetails: jest.fn(async () => ({ resolvedId: 'gp1' })),
  resolveGlobalPlace: jest.fn(async () => ({ globalPlaceDoc: null, legacyPlaceDoc: null })),
  ensureGlobalPlaceLink: jest.fn(async () => null)
}));
jest.mock('../../services/rewardService', () => ({ findVenueByPlace: jest.fn(async () => null) }));
jest.mock('../../services/requestDeduplicator', () => ({}));
jest.mock('../../services/profilePrivacy', () => ({ isPrivateProfile: () => false, noteProfilePrivacy: jest.fn() }));

const put = (col, id, data) => mockDb.collection(col).doc(id).set(data);
const call = async (handler, req) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  const next = jest.fn();
  await handler({ params: {}, query: {}, body: {}, headers: {}, ...req }, res, next);
  if (next.mock.calls.length && next.mock.calls[0][0]) throw next.mock.calls[0][0];
  return res;
};
const BUCKET_URL = 'https://firebasestorage.googleapis.com/v0/b/b.example/o/places%2Fa.jpg?alt=media&token=t';

beforeAll(() => { process.env.FIREBASE_STORAGE_BUCKET = 'b.example'; });

beforeEach(async () => {
  for (const name of ['users', 'circles', 'places', 'connections', 'reports', 'placeVideos', 'suggestions',
    'circleComments', 'circleShares', 'placeComments', 'messages', 'activities', 'video_comments']) {
    mockDb.rows(name).clear();
  }
  jest.clearAllMocks();
  await put('users', 'wes', { displayName: 'Wes', email: 'wes@example.com' });
  await put('users', 'sal', { displayName: 'Sal', email: 'sal@example.com', phoneNumber: '+1704', fcmTokens: ['t'], blockedUsers: [] });
  await put('users', 'stranger', { displayName: 'Stranger', email: 'stranger@example.com' });
  await put('users', 'blocker', { displayName: 'Blocker', blockedUsers: ['wes'] });
  await put('connections', 'c1', { userId: 'wes', connectedUserId: 'sal', status: 'accepted' });
  await put('connections', 'c2', { userId: 'wes', connectedUserId: 'blocker', status: 'accepted' });
});

describe('suggestions (findings 3b, 4)', () => {
  const { createNewSuggestion, withCurrentSuggestionPlaces } = require('../suggestionController');
  const send = (body, uid = 'wes') => call(createNewSuggestion, { user: { uid }, body });

  test('a directed suggestion goes to a connection', async () => {
    const res = await send({ message: 'Try this', recipientId: 'sal' });
    expect(res.statusCode).toBe(201);
    expect(res.body.data.recipientId).toBe('sal');
  });

  test('never to someone the sender is not connected to, nor across a block', async () => {
    expect((await send({ message: 'Hi', recipientId: 'stranger' })).statusCode).toBe(403);
    expect((await send({ message: 'Hi', recipientId: 'blocker' })).statusCode).toBe(403);
    expect(mockDb.rows('suggestions').size).toBe(0);
    expect(require('../../services/notificationService').notifyDirectedSuggestion).not.toHaveBeenCalled();
  });

  test("a place the sender may not see can't be attached", async () => {
    await put('circles', 'priv', { owner: 'sal', privacy: 'private' });
    await put('places', 'hidden', { name: 'Hideout', address: '9 Back St', category: 'bar', circleId: 'priv', addedBy: 'sal', privateNotes: 'code 4411' });
    const res = await send({ message: 'Look', placeId: 'hidden' });
    expect(res.statusCode).toBe(404);
    expect(mockDb.rows('suggestions').size).toBe(0);
  });

  test('a visible place is stored and returned as the venue only', async () => {
    await put('circles', 'open', { owner: 'sal', privacy: 'public' });
    await put('places', 'p1', {
      name: 'Canopy', address: '1 Main St', category: 'restaurant', circleId: 'open', addedBy: 'sal', privacy: 'followCircle',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      privateNotes: 'door code 4411', tags: ['date night'], sharedWith: ['ann'], userRating: 9
    });
    const res = await send({ message: 'Go', placeId: 'p1' });
    expect(res.statusCode).toBe(201);
    const stored = [...mockDb.rows('suggestions').values()][0];
    for (const card of [res.body.data.placeDetails, stored.placeDetails]) {
      expect(card).toMatchObject({ name: 'Canopy', address: '1 Main St', category: 'restaurant', addedBy: 'sal', privacy: 'followCircle' });
      for (const key of ['privateNotes', 'tags', 'sharedWith', 'userRating', 'circleId']) expect(card).not.toHaveProperty(key);
    }
  });

  test('a suggestion stored whole before the fix goes out as the venue only', async () => {
    const [out] = await withCurrentSuggestionPlaces([{ id: 's1', placeDetails: { id: 'p1', name: 'Canopy', address: '1 Main St', privateNotes: 'secret', tags: ['x'] } }]);
    expect(out.placeDetails).toMatchObject({ id: 'p1', name: 'Canopy' });
    expect(out.placeDetails).not.toHaveProperty('privateNotes');
    expect(out.placeDetails).not.toHaveProperty('tags');
  });
});

describe('circle comments and reports (finding 9)', () => {
  test("a circle owner can't delete a comment on someone else's circle by naming their own", async () => {
    const { deleteCircleComment } = require('../firebaseCircleController');
    await put('circles', 'mine', { owner: 'wes', privacy: 'public', commentsCount: 0 });
    await put('circles', 'theirs', { owner: 'sal', privacy: 'public', commentsCount: 1 });
    await put('circleComments', 'k1', { circleId: 'theirs', userId: 'stranger', text: 'Nice' });
    const res = await call(deleteCircleComment, { user: { uid: 'wes' }, params: { circleId: 'mine', commentId: 'k1' } });
    expect(res.statusCode).toBe(404);
    expect(mockDb.rows('circleComments').has('k1')).toBe(true);
  });

  test("a report names the content's real owner, not the one in the request", async () => {
    const { reportContent } = require('../reportController');
    await put('placeVideos', 'v1', { userId: 'sal', visibility: 'public' });
    const res = await call(reportContent, {
      user: { uid: 'wes' },
      body: { contentId: 'v1', contentType: 'moment', reason: 'spam', contentOwnerId: 'stranger' }
    });
    expect(res.statusCode).toBe(201);
    const report = [...mockDb.rows('reports').values()][0];
    expect(report).toMatchObject({ reportedUserId: 'sal', reportedUserIdSource: 'content' });
  });

  test('content that is not there names nobody; a type with no doc keeps the reporter\'s word, marked', async () => {
    const { contentOwnerOf } = require('../../services/moderationService');
    expect(await contentOwnerOf('moment', 'gone')).toEqual({ lookedUp: true, ownerId: null });
    expect(await contentOwnerOf('venue_image', 'x')).toEqual({ lookedUp: false, ownerId: null });
    await put('video_comments', 'vc1', { userId: 'sal', videoId: 'v1' });
    expect(await contentOwnerOf('video_comment', 'vc1')).toEqual({ lookedUp: true, ownerId: 'sal' });
  });
});

describe("someone else's circles (finding 3a)", () => {
  const { getUserPublicCircles } = require('../users/userController');

  beforeEach(async () => {
    await put('circles', 'c1', {
      owner: 'sal', privacy: 'public', name: 'Coffee', category: 'food', places: ['open', 'secret'], placesCount: 2,
      sharedWith: ['ann', 'invitee@example.com'], editors: ['ed'], followers: ['fan'],
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
    });
    await put('places', 'open', { circleId: 'c1', addedBy: 'sal', name: 'Open', createdAt: '2026-01-02' });
    await put('places', 'secret', { circleId: 'c1', addedBy: 'sal', name: 'Secret', privacy: 'private', createdAt: '2026-01-03' });
  });

  test('another person gets no private place ids, guests, editors or followers', async () => {
    const res = await call(getUserPublicCircles, { user: { uid: 'wes' }, params: { id: 'sal' } });
    const [circle] = res.body.circles;
    expect(circle).toMatchObject({ name: 'Coffee', owner: 'sal', privacy: 'public', places: ['open'], placesCount: 1 });
    expect(circle.sharedWith).toEqual([]);
    expect(circle.editors).toEqual([]);
    expect(circle.followers).toEqual(['fan']); // ids of people who chose to follow: kept for the card's count
  });

  test('the owner still gets their own circles in full', async () => {
    const res = await call(getUserPublicCircles, { user: { uid: 'sal' }, params: { id: 'sal' } });
    const [circle] = res.body.circles;
    expect(circle.places).toEqual(['open', 'secret']);
    expect(circle.sharedWith).toEqual(['ann', 'invitee@example.com']);
    expect(circle.editors).toEqual(['ed']);
  });
});

describe('editing a place in a shared circle (finding 5)', () => {
  const { updatePlace } = require('../places/placeController');

  beforeEach(async () => {
    await put('circles', 'c1', { owner: 'sal', privacy: 'private', sharedWith: ['wes', 'stranger'], editors: [] });
    await put('places', 'p1', { circleId: 'c1', addedBy: 'sal', name: 'Canopy', address: '1 Main St', category: 'restaurant' });
  });

  test('a guest the circle was only shown to cannot edit its places', async () => {
    const res = await call(updatePlace, { user: { uid: 'wes' }, params: { id: 'p1' }, body: { tags: ['mine now'] } });
    expect(res.statusCode).toBe(403);
    expect(mockDb.rows('places').get('p1').tags).toBeUndefined();
  });
});

describe('media addresses (finding 7)', () => {
  test('place media must be a file in our own bucket', async () => {
    const { uploadPlaceMedia } = require('../globalPlaceController');
    for (const mediaUrl of ['https://evil.example/pixel.gif', 'https://firebasestorage.googleapis.com/v0/b/other/o/a.jpg', undefined]) {
      const res = await call(uploadPlaceMedia, { user: { uid: 'wes' }, params: { placeId: 'g1' }, body: { mediaType: 'photo', mediaUrl } });
      expect(res.statusCode).toBe(400);
      expect(res.body.code).toBe('media_url_not_allowed');
    }
    // Our own upload gets past the check (and then finds no such place here)
    const ok = await call(uploadPlaceMedia, { user: { uid: 'wes' }, params: { placeId: 'g1' }, body: { mediaType: 'photo', mediaUrl: BUCKET_URL } });
    expect(ok.statusCode).toBe(404);
  });
});

describe('whole user records (finding 1)', () => {
  test("a moment carries its owner's card, never their record", async () => {
    const { getVideoDetails } = require('../video/videoFeedController');
    await put('placeVideos', 'v1', { userId: 'sal', visibility: 'public', deletedAt: null, uploadStatus: 'ready' });
    const res = await call(getVideoDetails, { user: { uid: 'wes' }, params: { videoId: 'v1' } });
    expect(res.statusCode).toBe(200);
    const user = res.body.data ? res.body.data.user : res.body.user;
    expect(user).toEqual({ _id: 'sal', id: 'sal', displayName: 'Sal', email: '' });
  });
});

describe('photos-debug (finding 6)', () => {
  test('the route sits behind the super-user gate', () => {
    const router = require('../../routes/globalPlaceRoutes');
    const layer = router.stack.find((l) => l.route && l.route.path === '/global/:placeId/photos-debug');
    const names = layer.route.stack.map((s) => s.handle);
    expect(names[0]).toBe(require('../../middleware/requireSuperUser'));
  });
});
