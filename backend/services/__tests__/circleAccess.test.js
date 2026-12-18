// "May this viewer open this circle?" — the single copy of the tier check that
// the per-place endpoints share. Public costs no reads; Inner Circle costs two.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));

const { canViewCircleFor, areConnected } = require('../circleAccess');
const { COLLECTIONS } = require('../../models/FirestoreModels');

const connect = (a, b) => mockDb.rows(COLLECTIONS.CONNECTIONS).set(`${a}_${b}`, { userId: a, connectedUserId: b, status: 'accepted' });
const circle = (privacy, extra = {}) => ({ owner: 'owner', privacy, ...extra });

beforeEach(() => {
  mockDb.rows(COLLECTIONS.CONNECTIONS).clear();
  mockDb.rows(COLLECTIONS.USERS).clear();
  mockDb.rows(COLLECTIONS.USERS).set('owner', { innerCircle: ['inner'] });
  connect('friend', 'owner');   // accepted in one direction is enough
  connect('owner', 'inner');
});

test('nothing or nobody: false', async () => {
  expect(await canViewCircleFor(null, 'x')).toBe(false);
  expect(await canViewCircleFor(circle('public'), null)).toBe(false);
});

test('owner and guest list win at every tier, including private', async () => {
  expect(await canViewCircleFor(circle('private'), 'owner')).toBe(true);
  expect(await canViewCircleFor(circle('private', { sharedWith: ['guest'] }), 'guest')).toBe(true);
  expect(await canViewCircleFor(circle('private'), 'friend')).toBe(false);
});

test('public is open to any signed-in viewer without a read', async () => {
  const spy = jest.spyOn(mockDb, 'collection');
  expect(await canViewCircleFor(circle('public'), 'stranger')).toBe(true);
  expect(spy).not.toHaveBeenCalled();
  spy.mockRestore();
});

test('connections tier needs an accepted connection in either direction', async () => {
  expect(await canViewCircleFor(circle('myNetwork'), 'friend')).toBe(true);
  expect(await canViewCircleFor(circle('my_network'), 'friend')).toBe(true);
  expect(await canViewCircleFor(circle('myNetwork'), 'stranger')).toBe(false);
  mockDb.rows(COLLECTIONS.CONNECTIONS).set('pending', { userId: 'pend', connectedUserId: 'owner', status: 'pending' });
  expect(await canViewCircleFor(circle('myNetwork'), 'pend')).toBe(false);
});

test('inner circle needs connection AND a place on the owner\'s current list', async () => {
  expect(await canViewCircleFor(circle('innerCircle'), 'inner')).toBe(true);
  expect(await canViewCircleFor(circle('innerCircle'), 'friend')).toBe(false);
  mockDb.rows(COLLECTIONS.USERS).set('owner', { innerCircle: [] });
  expect(await canViewCircleFor(circle('innerCircle'), 'inner')).toBe(false);
});

test('unknown and follow-circle tiers stop cold', async () => {
  expect(await canViewCircleFor(circle('followCircle'), 'friend')).toBe(false);
  expect(await canViewCircleFor(circle('banana'), 'friend')).toBe(false);
});

test('areConnected is symmetric', async () => {
  expect(await areConnected('owner', 'friend')).toBe(true);
  expect(await areConnected('friend', 'owner')).toBe(true);
  expect(await areConnected('friend', 'inner')).toBe(false);
});

// Security audit 2026-12-18: the guest list lets someone SEE a circle; writing
// in it takes the owner, an editor, or a share that says so.
describe('who may write in a circle', () => {
  const { circleWriteRights, bestShareLevel, circleWriteRightsFor } = require('../circleAccess');
  const shared = { owner: 'owner', editors: ['ed'], sharedWith: ['guest', 'adder', 'collab'] };

  test('owner and editors add and edit', () => {
    expect(circleWriteRights(shared, 'owner')).toEqual({ canAddPlaces: true, canEditPlaces: true });
    expect(circleWriteRights(shared, 'ed')).toEqual({ canAddPlaces: true, canEditPlaces: true });
  });

  test('a guest with no share, or a view-only one, writes nothing', () => {
    expect(circleWriteRights(shared, 'guest', null)).toEqual({ canAddPlaces: false, canEditPlaces: false });
    expect(circleWriteRights(shared, 'guest', 'view_only')).toEqual({ canAddPlaces: false, canEditPlaces: false });
  });

  test('"can add places" adds but does not edit; "can edit" does both', () => {
    expect(circleWriteRights(shared, 'adder', 'can_add_places')).toEqual({ canAddPlaces: true, canEditPlaces: false });
    expect(circleWriteRights(shared, 'collab', 'can_edit')).toEqual({ canAddPlaces: true, canEditPlaces: true });
  });

  test('a share row without a seat on the guest list (unshared) grants nothing', () => {
    expect(circleWriteRights(shared, 'gone', 'can_edit')).toEqual({ canAddPlaces: false, canEditPlaces: false });
    expect(circleWriteRights(null, 'owner')).toEqual({ canAddPlaces: false, canEditPlaces: false });
  });

  test('the best unexpired share counts; expired, email and link shares do not', () => {
    const now = Date.parse('2026-12-18T00:00:00Z');
    expect(bestShareLevel([
      { shareType: 'registered_user', accessLevel: 'can_edit', expiresAt: '2026-12-01T00:00:00Z' },
      { shareType: 'registered_user', accessLevel: 'can_add_places' },
      { shareType: 'link', accessLevel: 'can_edit' }
    ], now)).toBe('can_add_places');
    expect(bestShareLevel([{ shareType: 'registered_user' }], now)).toBe('view_only');
    expect(bestShareLevel([], now)).toBe(null);
  });

  test('read from the share rows for a guest', async () => {
    mockDb.rows(COLLECTIONS.CIRCLE_SHARES).clear();
    mockDb.rows(COLLECTIONS.CIRCLE_SHARES).set('s1', { circleId: 'c1', sharedWith: 'collab', shareType: 'registered_user', accessLevel: 'can_edit' });
    mockDb.rows(COLLECTIONS.CIRCLE_SHARES).set('s2', { circleId: 'c1', sharedWith: 'guest', shareType: 'registered_user', accessLevel: 'view_only' });
    mockDb.rows(COLLECTIONS.CIRCLE_SHARES).set('s3', { circleId: 'other', sharedWith: 'guest', shareType: 'registered_user', accessLevel: 'can_edit' });
    expect(await circleWriteRightsFor(shared, 'c1', 'collab')).toEqual({ canAddPlaces: true, canEditPlaces: true });
    expect(await circleWriteRightsFor(shared, 'c1', 'guest')).toEqual({ canAddPlaces: false, canEditPlaces: false });
    expect(await circleWriteRightsFor(shared, 'c1', 'stranger')).toEqual({ canAddPlaces: false, canEditPlaces: false });
  });
});

// Security audit 2026-12-18: a circle doc's raw `places` names every save in
// it; someone else gets only the ids of places they may see, and none of the
// lists of other people on the circle.
describe("someone else's circles in a list", () => {
  const { circlesForViewer, canSeePlaceFor } = require('../circleAccess');
  const { makeViewerContext } = require('../viewerContext');

  beforeEach(() => {
    mockDb.rows(COLLECTIONS.PLACES).clear();
    mockDb.rows(COLLECTIONS.CIRCLES).clear();
    mockDb.rows(COLLECTIONS.PLACES).set('open', { circleId: 'c1', addedBy: 'owner', createdAt: '2026-01-02' });
    mockDb.rows(COLLECTIONS.PLACES).set('secret', { circleId: 'c1', addedBy: 'owner', privacy: 'private', createdAt: '2026-01-03' });
    mockDb.rows(COLLECTIONS.PLACES).set('trashed', { circleId: 'c1', addedBy: 'owner', deletedAt: '2026-01-04', createdAt: '2026-01-04' });
  });

  const c1 = {
    _id: 'c1', owner: 'owner', privacy: 'public', name: 'Coffee',
    places: ['open', 'secret', 'trashed'], placesCount: 3,
    sharedWith: ['guest', 'invitee@example.com'], editors: ['ed'], followers: ['viewer', 'fan'],
    likes: ['fan'], activeShares: ['s1'], shareSettings: { allowResharing: true }
  };

  test('a viewer gets visible place ids and only their own seat on each list', async () => {
    const ctx = makeViewerContext({ viewerId: 'viewer' });
    const [out] = await circlesForViewer([c1], 'viewer', ctx);
    expect(out.places).toEqual(['open']);
    expect(out.placesCount).toBe(1);
    expect(out.sharedWith).toEqual([]);
    expect(out.editors).toEqual([]);
    expect(out.followers).toEqual(['viewer', 'fan']);
    expect(out.likes).toEqual(['fan']);
    expect(out.activeShares).toEqual([]);
    expect(out.shareSettings).toBeUndefined();
    expect(out).toMatchObject({ _id: 'c1', owner: 'owner', privacy: 'public', name: 'Coffee' });
  });

  test('the owner gets their own circle untouched', async () => {
    const [out] = await circlesForViewer([c1], 'owner', makeViewerContext({ viewerId: 'owner' }));
    expect(out).toBe(c1);
  });

  test('one place: the place rule, read with its circle', async () => {
    mockDb.rows(COLLECTIONS.CIRCLES).set('c1', { owner: 'owner', privacy: 'public' });
    mockDb.rows(COLLECTIONS.CIRCLES).set('c2', { owner: 'owner', privacy: 'private' });
    expect(await canSeePlaceFor({ circleId: 'c1', addedBy: 'owner' }, 'viewer')).toBe(true);
    expect(await canSeePlaceFor({ circleId: 'c1', addedBy: 'owner', privacy: 'private' }, 'viewer')).toBe(false);
    expect(await canSeePlaceFor({ circleId: 'c2', addedBy: 'owner' }, 'viewer')).toBe(false);
    expect(await canSeePlaceFor({ circleId: 'c2', addedBy: 'owner', privacy: 'private' }, 'owner')).toBe(true);
    expect(await canSeePlaceFor({ circleId: 'c1', addedBy: 'owner', deletedAt: '2026-01-01' }, 'viewer')).toBe(false);
  });
});
