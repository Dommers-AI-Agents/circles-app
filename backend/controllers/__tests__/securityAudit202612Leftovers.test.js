// Security audit 2026-12-18, the leftover items: each test pins one fix at
// its handler, against the in-memory Firestore.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  admin: { firestore: { FieldPath: { documentId: () => '__name__' }, FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue } },
  getFirestore: () => mockDb,
  getAuth: () => ({}),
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
const mockRewardService = { findVenueByPlace: jest.fn(async () => null), resolveOwnerUserId: jest.fn(async () => null), assignVenueOwner: jest.fn(async () => {}) };
jest.mock('../../services/rewardService', () => mockRewardService);
jest.mock('../../services/requestDeduplicator', () => ({}));
jest.mock('../../services/profilePrivacy', () => ({ isPrivateProfile: () => false, noteProfilePrivacy: jest.fn() }));


jest.mock('../../services/subscriptionLimitService', () => ({ canCreateCircle: jest.fn(async () => ({ canCreate: true })) }));
jest.mock('../../services/activityService', () => ({ ...jest.requireActual('../../services/activityService'), trackCircleCreated: jest.fn(async () => {}) }));
const mockNotes = [];
jest.mock('../../services/securityWatch', () => ({ note: (kind, what) => mockNotes.push({ kind, ...what }) }));

const put = (col, id, data) => mockDb.collection(col).doc(id).set(data);
const call = async (handler, req) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  const next = jest.fn();
  await handler({ params: {}, query: {}, body: {}, headers: {}, ...req }, res, next);
  if (next.mock.calls.length && next.mock.calls[0][0]) throw next.mock.calls[0][0];
  return res;
};

beforeEach(async () => {
  for (const name of ['users', 'circles', 'places', 'connections', 'circleShares', 'stickerVenues', 'globalPlaces']) mockDb.rows(name).clear();
  jest.clearAllMocks();
  mockNotes.length = 0;
  await put('users', 'wes', { displayName: 'Wes', email: 'wes@example.com' });
  await put('users', 'sal', { displayName: 'Sal', email: 'sal@example.com' });
  await put('users', 'stranger', { displayName: 'Stranger', email: 'stranger@example.com' });
  await put('connections', 'c1', { userId: 'wes', connectedUserId: 'sal', status: 'accepted' });
});

describe('circle lists name only the places the viewer may see (item 1)', () => {
  const { getCirclesSharedWithMe, getMyNetworkCircles, getSharedCircles } = require('../circleSharingController');

  beforeEach(async () => {
    await put('circles', 'open', {
      owner: 'sal', name: 'Eats', privacy: 'public', allowNetworkEdit: true, sharedWith: ['ann', 'wes'], editors: ['bob'],
      places: ['p-priv', 'p-pub', 'p-trash', 'p-gone'], placesCount: 4, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
    });
    await put('places', 'p-pub', { circleId: 'open', addedBy: 'sal', name: 'Canopy', privacy: 'followCircle', createdAt: '2026-01-02T00:00:00.000Z' });
    await put('places', 'p-priv', { circleId: 'open', addedBy: 'sal', name: 'Hideout', privacy: 'private', createdAt: '2026-01-03T00:00:00.000Z' });
    await put('places', 'p-trash', { circleId: 'open', addedBy: 'sal', name: 'Old', privacy: 'followCircle', deletedAt: '2026-02-01T00:00:00.000Z' });
  });

  const expectNarrowed = (circle) => {
    expect(circle.places).toEqual(['p-pub']);
    expect(circle.placesCount).toBe(1);
    // Yesterday's fix still holds: other people's ids are gone, the viewer's own stays
    expect(circle.sharedWith).toEqual(['wes']);
    expect(circle.editors).toEqual([]);
    expect(circle.ownerDetails).toMatchObject({ displayName: 'Sal' });
    expect(JSON.stringify(circle)).not.toContain('p-priv');
  };

  test('circles shared with me', async () => {
    const res = await call(getCirclesSharedWithMe, { user: { uid: 'wes' } });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expectNarrowed(res.body.data[0]);
  });

  test('my network circles', async () => {
    const res = await call(getMyNetworkCircles, { user: { uid: 'wes' } });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expectNarrowed(res.body.data[0]);
  });

  test("the owner's own list is untouched, with its shares", async () => {
    await put('circleShares', 's1', { circleId: 'open', sharedBy: 'sal', sharedWith: 'wes', shareType: 'registered_user', createdAt: '2026-01-05T00:00:00.000Z' });
    const res = await call(getSharedCircles, { user: { uid: 'sal' } });
    expect(res.statusCode).toBe(200);
    expect(res.body.data[0].places).toEqual(['p-priv', 'p-pub', 'p-trash', 'p-gone']);
    expect(res.body.data[0].sharedWith).toEqual(['ann', 'wes']);
    expect(res.body.data[0].activeShares).toHaveLength(1);
  });

  test('a circle someone shared but does not own goes out narrowed, with their own shares', async () => {
    await put('circleShares', 's2', { circleId: 'open', sharedBy: 'wes', sharedWith: 'stranger', shareType: 'registered_user', createdAt: '2026-01-06T00:00:00.000Z' });
    const res = await call(getSharedCircles, { user: { uid: 'wes' } });
    expect(res.statusCode).toBe(200);
    expect(res.body.data[0].places).toEqual(['p-pub']);
    expect(res.body.data[0].activeShares.map((s) => s.sharedWith)).toEqual(['stranger']);
  });
});

describe('photo addresses on a place (item 3)', () => {
  const { updatePlace } = require('../places/placeController');
  const GOOD = 'https://firebasestorage.googleapis.com/v0/b/b.example/o/circles%2Fnew.jpg?alt=media&token=t';
  const GOOGLE = 'https://lh3.googleusercontent.com/places/abc=s1600';

  beforeEach(async () => {
    await put('circles', 'mine', { owner: 'wes', privacy: 'public' });
    await put('places', 'p1', { circleId: 'mine', addedBy: 'wes', name: 'Canopy', address: '1 Main St', category: 'restaurant',
      location: { type: 'Point', coordinates: [-80.84, 35.22] }, photos: ['http://old.example/kept.jpg'] });
  });

  test('addPhotos keeps plain https addresses and silently drops the rest', async () => {
    const res = await call(updatePlace, { user: { uid: 'wes' }, params: { id: 'p1' }, body: {
      addPhotos: [GOOD, 'javascript:alert(1)', 'https://evil.example/a.jpg"onerror="x', 'http://plain.example/a.jpg', 42, GOOGLE]
    } });
    expect(res.statusCode).toBe(200);
    const stored = mockDb.rows('places').get('p1');
    expect(stored.photos).toEqual(['http://old.example/kept.jpg', GOOD, GOOGLE]);
    expect(stored.ownPhotoUrl).toBe(GOOD);
    expect(stored.addPhotos).toBeUndefined();
    expect(mockNotes.map((n) => n.kind)).toEqual(['media_url_refused']);
  });

  test('nothing usable: nothing is added, the save is not marked as having its own photos', async () => {
    const res = await call(updatePlace, { user: { uid: 'wes' }, params: { id: 'p1' }, body: { addPhotos: ['javascript:alert(1)'] } });
    expect(res.statusCode).toBe(200);
    const stored = mockDb.rows('places').get('p1');
    expect(stored.photos).toEqual(['http://old.example/kept.jpg']);
    expect(stored.hasOwnPhotos).toBeUndefined();
    expect(stored.ownPhotoUrl).toBeUndefined();
  });

  test('a whole photos array: what was there stays, a new entry must be a plain https address', async () => {
    const res = await call(updatePlace, { user: { uid: 'wes' }, params: { id: 'p1' }, body: {
      photos: ['http://old.example/kept.jpg', 'data:text/html,<script>1</script>', GOOD], ownPhotoUrl: 'javascript:alert(1)'
    } });
    expect(res.statusCode).toBe(200);
    const stored = mockDb.rows('places').get('p1');
    expect(stored.photos).toEqual(['http://old.example/kept.jpg', GOOD]);
    expect(stored.ownPhotoUrl).toBeUndefined();
  });

  test('removePhotos still removes by the exact text', async () => {
    const res = await call(updatePlace, { user: { uid: 'wes' }, params: { id: 'p1' }, body: { removePhotos: ['http://old.example/kept.jpg'], addPhotos: [GOOD] } });
    expect(res.statusCode).toBe(200);
    expect(mockDb.rows('places').get('p1').photos).toEqual([GOOD]);
    expect(mockNotes).toEqual([]);
  });
});

describe('creating a circle (item 10)', () => {
  const { createCircle } = require('../firebaseCircleController');
  const created = () => [...mockDb.rows('circles').values()][0];

  test('the server-owned fields never come from the request', async () => {
    const res = await call(createCircle, { user: { uid: 'wes' }, body: {
      name: 'Coffee', description: 'Good ones', privacy: 'myNetwork', category: 'food', tags: ['espresso'], showOnMap: false, location: 'Charlotte',
      owner: 'sal', places: ['someone-elses-place'], placesCount: 99, followers: ['a', 'b'], likes: ['a'], likesCount: 50, commentsCount: 7,
      activeShares: [{ sharedWith: 'x' }], isSystemCircle: true, isCheckInCircle: true, isFollowedPlacesCircle: true, createdAt: '2000-01-01'
    } });
    expect(res.statusCode).toBe(201);
    const circle = created();
    expect(circle).toMatchObject({
      name: 'Coffee', description: 'Good ones', privacy: 'myNetwork', category: 'food', tags: ['espresso'], showOnMap: false, location: 'Charlotte',
      owner: 'wes', places: [], placesCount: 0, followers: [], likes: [], likesCount: 0, commentsCount: 0, activeShares: [],
      isSystemCircle: false, isCheckInCircle: false, isFollowedPlacesCircle: false, sharedWith: [], editors: []
    });
    expect(circle.createdAt).not.toBe('2000-01-01');
    expect(res.body.circle).toMatchObject({ name: 'Coffee', owner: 'wes' });
  });

  test('guests and editors must be connections', async () => {
    const ok = await call(createCircle, { user: { uid: 'wes' }, body: { name: 'With Sal', privacy: 'private', category: 'food', sharedWith: ['sal'], editors: ['sal'] } });
    expect(ok.statusCode).toBe(201);
    expect(created()).toMatchObject({ sharedWith: ['sal'], editors: ['sal'] });
    for (const body of [{ sharedWith: ['stranger'] }, { editors: ['stranger'] }]) {
      const res = await call(createCircle, { user: { uid: 'wes' }, body: { name: 'Nope', privacy: 'private', category: 'food', ...body } });
      expect(res.statusCode).toBe(400);
      expect(res.body.code).toBe('SHARED_WITH_NOT_CONNECTED');
    }
    expect(mockDb.rows('circles').size).toBe(1);
  });

  test('what the apps send still makes the same circle', async () => {
    const res = await call(createCircle, { user: { uid: 'wes' }, body: { showOnMap: true, name: 'Plain', privacy: 'public', audienceListId: null, category: 'other' } });
    expect(res.statusCode).toBe(201);
    expect(created()).toMatchObject({ name: 'Plain', owner: 'wes', privacy: 'public', showOnMap: true, category: 'other' });
  });
});

describe('duplicate-connections (item 11)', () => {
  test('the route sits behind the super-user gate', () => {
    const router = require('../../routes/firebaseUserRoutes');
    const layer = router.stack.find((l) => l.route && l.route.path === '/me/duplicate-connections');
    expect(layer.route.stack[0].handle).toBe(jest.requireActual('../../middleware/requireSuperUser'));
    expect(layer.route.stack).toHaveLength(2);
  });
});

describe('a store team member set by email (item 12)', () => {
  const { noteIfUnprovenTeamEmail } = require('../../services/storeTeamWatch');
  const { addVenueManager } = require('../venues/venueManagersController');
  const { setVenueOwner } = require('../venues/venueAdminController');
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  beforeEach(async () => {
    await put('users', 'proven', { email: 'pat@example.com', createdAt: '2026-12-20T00:00:00.000Z', emailProvenAt: '2026-12-20T00:01:00.000Z' });
    await put('users', 'unproven', { email: 'una@example.com', createdAt: '2026-12-20T00:00:00.000Z', linkedProviders: { manual: 'x' } });
    await put('stickerVenues', 'v1', { name: 'Caffeena', ownerUserId: 'wes', managerUserIds: [] });
  });

  test('the kind exists, is not urgent and has no burst', () => {
    const rule = jest.requireActual('../../services/securityWatch/rules').KINDS.store_team_unproven_email;
    expect(rule.label).toBeTruthy();
    expect(rule.meaning).toBeTruthy();
    expect(rule.urgent).toBeUndefined();
    expect(rule.burst).toBeUndefined();
  });

  test('recorded only for an account that never proved its email; never throws', async () => {
    expect(await noteIfUnprovenTeamEmail({ userId: 'proven', email: 'pat@example.com', venueId: 'v1', role: 'manager' })).toBe(false);
    expect(await noteIfUnprovenTeamEmail({ userId: 'nobody', email: 'x@example.com', venueId: 'v1', role: 'manager' })).toBe(false);
    expect(await noteIfUnprovenTeamEmail({ userId: 'unproven', email: 'una@example.com', venueId: 'v1', role: 'owner' },
      { db: { collection: () => { throw new Error('down'); } } })).toBe(false);
    expect(mockNotes).toEqual([]);
    expect(await noteIfUnprovenTeamEmail({ userId: 'unproven', email: 'una@example.com', venueId: 'v1', venueName: 'Caffeena', role: 'owner' })).toBe(true);
    expect(mockNotes).toEqual([{ kind: 'store_team_unproven_email', req: null, email: 'una@example.com',
      detail: { store: 'Caffeena (v1)', account: 'unproven', role: 'owner', accountMade: '2026-12-20T00:00:00.000Z' } }]);
  });

  test('adding a manager by email still works, and is recorded when the account is unproven', async () => {
    const venue = { venueId: 'v1', name: 'Caffeena', ownerUserId: 'wes', managerUserIds: [] };
    mockRewardService.resolveOwnerUserId.mockResolvedValueOnce('unproven');
    const res = await call(addVenueManager, { user: { uid: 'wes' }, isPrimaryVenueOwner: true, venue, body: { email: 'Una@Example.com' } });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.managers.map((m) => m.userId)).toEqual(['unproven']);
    expect(mockDb.rows('stickerVenues').get('v1').managerUserIds).toEqual(['unproven']);
    await settle();
    expect(mockNotes).toHaveLength(1);
    expect(mockNotes[0]).toMatchObject({ kind: 'store_team_unproven_email', email: 'una@example.com', detail: { account: 'unproven', role: 'manager', store: 'Caffeena (v1)' } });

    mockNotes.length = 0;
    mockRewardService.resolveOwnerUserId.mockResolvedValueOnce('proven');
    const ok = await call(addVenueManager, { user: { uid: 'wes' }, isPrimaryVenueOwner: true, venue: { ...venue, managerUserIds: ['unproven'] }, body: { email: 'pat@example.com' } });
    expect(ok.statusCode).toBe(200);
    await settle();
    expect(mockNotes).toEqual([]);
  });

  test('assigning an owner by email still works, and is recorded when the account is unproven', async () => {
    mockRewardService.resolveOwnerUserId.mockResolvedValueOnce('unproven');
    const res = await call(setVenueOwner, { user: { uid: 'admin', isSuperUser: true }, params: { venueId: 'v1' }, body: { email: 'una@example.com' } });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toEqual({ venueId: 'v1', ownerEmail: 'una@example.com' });
    expect(mockRewardService.assignVenueOwner).toHaveBeenCalledWith('v1', { ownerUserId: 'unproven', ownerEmail: 'una@example.com' });
    await settle();
    expect(mockNotes).toHaveLength(1);
    expect(mockNotes[0]).toMatchObject({ kind: 'store_team_unproven_email', detail: { account: 'unproven', role: 'owner', store: 'Caffeena (v1)' } });
  });
});
