// Security audit 2026-12-18: likes, reactions, comments and responses ask the
// same question the feed and the detail page ask — may this person see the
// moment / activity / check-in — and a block either way reads as "not found".
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));
const mockPrivateProfiles = new Set();
jest.mock('../profilePrivacy', () => ({ isPrivateProfile: (id) => mockPrivateProfiles.has(id) }));

const access = require('../interactionAccess');
const { makeViewerContext } = require('../viewerContext');
const { COLLECTIONS } = require('../../models/FirestoreModels');

const put = (col, id, data) => mockDb.rows(col).set(id, data);
const connect = (a, b) => put(COLLECTIONS.CONNECTIONS, `${a}_${b}`, { userId: a, connectedUserId: b, status: 'accepted' });

beforeEach(() => {
  for (const c of [COLLECTIONS.USERS, COLLECTIONS.CONNECTIONS, COLLECTIONS.PLACE_VIDEOS, COLLECTIONS.ACTIVITIES,
    COLLECTIONS.CHECK_INS, COLLECTIONS.CIRCLES, COLLECTIONS.CONVERSATIONS]) mockDb.rows(c).clear();
  mockPrivateProfiles.clear();
  put(COLLECTIONS.USERS, 'owner', { displayName: 'Owner' });
  put(COLLECTIONS.USERS, 'friend', { displayName: 'Friend' });
  put(COLLECTIONS.USERS, 'stranger', { displayName: 'Stranger' });
  put(COLLECTIONS.USERS, 'blocked', { displayName: 'Blocked', blockedBy: ['owner'] });
  put(COLLECTIONS.USERS, 'blocker', { displayName: 'Blocker', blockedUsers: ['owner'] });
  connect('friend', 'owner');
  connect('blocked', 'owner');
});

describe('momentVerdict (pure)', () => {
  const none = makeViewerContext({ viewerId: 'stranger' });
  const friend = makeViewerContext({ viewerId: 'friend', connections: ['owner'] });
  const blocked = makeViewerContext({ viewerId: 'blocked', connections: ['owner'], excluded: ['owner'] });
  const moment = (visibility, extra = {}) => ({ userId: 'owner', visibility, deletedAt: null, ...extra });

  test.each([
    ['a public moment, to anyone', moment('public'), 'stranger', none, {}, 'ok'],
    ['a connections moment, to a stranger', moment('network'), 'stranger', none, {}, 'denied'],
    ['a connections moment, to a connection', moment('network'), 'friend', friend, {}, 'ok'],
    ['a private moment, to a connection', moment('private'), 'friend', friend, {}, 'denied'],
    ['a moment with no tier at all, to a connection', moment(undefined), 'friend', friend, {}, 'denied'],
    ['a private moment, to its owner', moment('private'), 'owner', null, {}, 'ok'],
    ['a public moment, across a block', moment('public'), 'blocked', blocked, {}, 'missing'],
    ['a reported-and-hidden moment, to a connection', moment('public', { moderationStatus: 'under_review' }), 'friend', friend, {}, 'missing'],
    ['a reported-and-hidden moment, to its owner', moment('public', { moderationStatus: 'under_review' }), 'owner', null, {}, 'ok'],
    ['a deleted moment', moment('public', { deletedAt: '2026-12-01' }), 'friend', friend, {}, 'missing'],
    ['a moment that ran out', moment('public'), 'friend', friend, { expired: true }, 'gone'],
    ['no moment', null, 'friend', friend, {}, 'missing']
  ])('%s', (_, video, viewerId, ctx, options, verdict) => {
    expect(access.momentVerdict(video, viewerId, ctx, options)).toBe(verdict);
  });
});

test('a public moment on a private profile needs a follow or a connection', () => {
  mockPrivateProfiles.add('owner');
  const video = { userId: 'owner', visibility: 'public', deletedAt: null };
  expect(access.momentVerdict(video, 'stranger', makeViewerContext({ viewerId: 'stranger' }))).toBe('denied');
  expect(access.momentVerdict(video, 'fan', makeViewerContext({ viewerId: 'fan', following: ['owner'] }))).toBe('ok');
});

describe('assertCanSeeMoment', () => {
  beforeEach(() => {
    put(COLLECTIONS.PLACE_VIDEOS, 'pub', { userId: 'owner', visibility: 'public', deletedAt: null });
    put(COLLECTIONS.PLACE_VIDEOS, 'net', { userId: 'owner', visibility: 'network', deletedAt: null });
    put(COLLECTIONS.PLACE_VIDEOS, 'priv', { userId: 'owner', visibility: 'private', deletedAt: null });
  });

  test('lets in whoever the moment page lets in', async () => {
    await expect(access.assertCanSeeMoment('pub', 'stranger')).resolves.toMatchObject({ data: { visibility: 'public' } });
    await expect(access.assertCanSeeMoment('net', 'friend')).resolves.toBeTruthy();
    await expect(access.assertCanSeeMoment('priv', 'owner')).resolves.toBeTruthy();
  });

  test('refuses everyone else, and a block reads as missing', async () => {
    await expect(access.assertCanSeeMoment('net', 'stranger')).rejects.toMatchObject({ status: 403 });
    await expect(access.assertCanSeeMoment('priv', 'friend')).rejects.toMatchObject({ status: 403 });
    await expect(access.assertCanSeeMoment('pub', 'blocked')).rejects.toMatchObject({ status: 404 });
    await expect(access.assertCanSeeMoment('pub', 'blocker')).rejects.toMatchObject({ status: 404 });
    await expect(access.assertCanSeeMoment('nope', 'friend')).rejects.toMatchObject({ status: 404 });
    await expect(access.assertCanSeeMoment('', 'friend')).rejects.toMatchObject({ status: 404 });
  });
});

describe('activities', () => {
  test('momentIdOf: the moment a row is about', () => {
    expect(access.momentIdOf({ targetType: 'place_video', targetId: 'v1' })).toBe('v1');
    expect(access.momentIdOf({ type: 'video_liked', metadata: { videoId: 'v2' } })).toBe('v2');
    expect(access.momentIdOf({ type: 'place_added', targetType: 'place', targetId: 'p1' })).toBe(null);
  });

  beforeEach(() => {
    put(COLLECTIONS.CIRCLES, 'open', { owner: 'owner', privacy: 'public' });
    put(COLLECTIONS.CIRCLES, 'closed', { owner: 'owner', privacy: 'private' });
    put(COLLECTIONS.ACTIVITIES, 'a-open', { actorId: 'owner', type: 'place_added', targetType: 'place', targetId: 'p1', circleId: 'open' });
    put(COLLECTIONS.ACTIVITIES, 'a-closed', { actorId: 'owner', type: 'place_added', targetType: 'place', targetId: 'p2', circleId: 'closed' });
    put(COLLECTIONS.ACTIVITIES, 'a-moment', { actorId: 'owner', type: 'video_uploaded', targetType: 'place_video', targetId: 'pub',
      metadata: { momentOwnerId: 'owner', momentVisibility: 'public' } });
    put(COLLECTIONS.PLACE_VIDEOS, 'pub', { userId: 'owner', visibility: 'public', deletedAt: null });
  });

  test('a connection sees what the feed shows them, and nothing from a circle they cannot open', async () => {
    await expect(access.assertCanSeeActivity('a-open', 'friend')).resolves.toBeTruthy();
    await expect(access.assertCanSeeActivity('a-closed', 'friend')).rejects.toMatchObject({ status: 403 });
    await expect(access.assertCanSeeActivity('a-closed', 'owner')).resolves.toBeTruthy();
  });

  test('a stranger is not in the feed, but may react to a public moment they can open', async () => {
    await expect(access.assertCanSeeActivity('a-open', 'stranger')).rejects.toMatchObject({ status: 403 });
    await expect(access.assertCanSeeActivity('a-moment', 'stranger')).resolves.toBeTruthy();
  });

  test('never across a block, even for a connection', async () => {
    await expect(access.assertCanSeeActivity('a-open', 'blocked')).rejects.toMatchObject({ status: 403 });
    await expect(access.assertCanSeeActivity('a-moment', 'blocker')).rejects.toMatchObject({ status: 403 });
  });

  test('an unknown id: an error for a write, an empty answer for a read', async () => {
    await expect(access.assertCanSeeActivity('nope', 'friend')).rejects.toMatchObject({ status: 404 });
    await expect(access.assertCanSeeActivity('nope', 'friend', { missingOk: true })).resolves.toBe(null);
  });

  test('a group is judged row by row', async () => {
    await expect(access.assertCanSeeActivities(['a-open'], 'friend')).resolves.toBeUndefined();
    await expect(access.assertCanSeeActivities(['a-open', 'a-closed'], 'friend')).rejects.toMatchObject({ status: 403 });
  });
});

describe('check-ins', () => {
  const checkIn = (extra = {}) => ({ userId: 'owner', showInActivityFeed: true, notifiedUsers: [], ...extra });

  test('a connection sees one posted to the feed; a stranger does not', async () => {
    expect(await access.canSeeCheckIn(checkIn(), 'friend')).toBe(true);
    expect(await access.canSeeCheckIn(checkIn(), 'stranger')).toBe(false);
    expect(await access.canSeeCheckIn(checkIn(), 'owner')).toBe(true);
  });

  test('a private check-in is its owner\'s alone; one sent by name reaches that person', async () => {
    expect(await access.canSeeCheckIn(checkIn({ isPrivate: true }), 'friend')).toBe(false);
    expect(await access.canSeeCheckIn(checkIn({ showInActivityFeed: false, notifiedUsers: ['friend'] }), 'friend')).toBe(true);
  });

  test('a group it was sent to; never across a block', async () => {
    put(COLLECTIONS.CONVERSATIONS, 'g1', { participants: ['owner', 'stranger'] });
    expect(await access.canSeeCheckIn(checkIn({ showInActivityFeed: false, notifiedGroups: ['g1'] }), 'stranger')).toBe(true);
    expect(await access.canSeeCheckIn(checkIn(), 'blocked')).toBe(false);
  });
});
