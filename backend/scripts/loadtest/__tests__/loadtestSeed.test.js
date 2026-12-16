// mint-users.js and seed.js, run for real against a writer that only
// records: every document must be one the server's read paths accept.
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockWrites = new Map(); // "collection/id" -> data
const mockCreated = [];
const mockDotenv = jest.fn();
jest.mock('dotenv', () => ({ config: mockDotenv }));
jest.mock('../../../config/firebase', () => ({
  getFirestore: () => ({ collection: () => ({ doc: () => ({}) }) }),
  FieldValue: {}
}));
jest.mock('../lib/guard', () => {
  const real = jest.requireActual('../lib/guard');
  const writer = {
    onWriteError: () => {},
    set: (ref, data, options) => {
      const before = options && options.merge ? (mockWrites.get(ref.path) || {}) : {};
      mockWrites.set(ref.path, { ...before, ...data });
      return Promise.resolve();
    },
    create: (ref, data) => { mockCreated.push(ref.path); mockWrites.set(ref.path, data); return Promise.resolve(); },
    flush: async () => {}, close: async () => {}
  };
  const db = { bulkWriter: () => writer, collection: (name) => ({ doc: (id) => ({ path: `${name}/${id}` }) }) };
  return { ...real, initStagingFirestore: jest.fn(() => ({ db, admin: jest.requireActual('firebase-admin') })) };
});

const guard = require('../lib/guard');
const models = require('../../../models/FirestoreModels');
const admin = require('firebase-admin');
const geofire = require('geofire-common');

const PROJECT = 'fc-staging-test';
const USERS = 60;
let dir;
const docs = (collection) => [...mockWrites.entries()].filter(([key]) => key.startsWith(`${collection}/`)).map(([key, data]) => ({ id: key.split('/')[1], ...data }));

beforeAll(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-loadtest-seed-'));
  fs.writeFileSync(path.join(dir, '.env.staging'), `FIREBASE_PROJECT_ID=${PROJECT}\nJWT_SECRET=${'s'.repeat(40)}\n`);
  const common = ['--project', PROJECT, '--users', String(USERS), '--env-file', path.join(dir, '.env.staging'), '--data-dir', dir];
  await require('../mint-users').main(common);
  await require('../seed').main([...common, '--venues-per-city', '40', '--conversation-share', '0.6']);
});
afterAll(() => jest.restoreAllMocks());

test('only the staging project is opened, and the production .env is never loaded', () => {
  expect(guard.initStagingFirestore).toHaveBeenCalledWith(PROJECT, expect.anything());
  expect(mockDotenv).not.toHaveBeenCalled();
});

test('people: ordinary accounts with search fields, a token each, never overwritten', () => {
  const users = docs('users');
  expect(users).toHaveLength(USERS);
  expect(mockCreated.filter((p) => p.startsWith('users/'))).toHaveLength(USERS); // create, not set: a re-run leaves them alone
  const { isHiddenAccount } = require('../../../services/hiddenAccounts');
  const { needsSearchFields } = require('../../../services/userSearchService');
  users.forEach((user) => {
    expect(user.id).toMatch(/^lt[0-9a-f]{16}$/);
    expect(user.uid).toBe(user.id);
    expect(isHiddenAccount(user)).toBe(false);          // or the server does less work for them
    expect(user.isTestAccount).toBeUndefined();
    expect(needsSearchFields(user)).toBe(false);         // or the first request writes them
    expect(user.location).toMatch(/, [A-Z]{2}$/);        // or GET /connections writes an assumed one
    expect(user.deviceTokens).toEqual([]);
    expect(Array.isArray(user.following)).toBe(true);
    expect(user.following).toEqual(user.followers);
  });
  const lines = fs.readFileSync(path.join(dir, 'tokens.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  expect(lines).toHaveLength(USERS);
  const jwt = require('jsonwebtoken');
  const decoded = jwt.verify(lines[3].token, 's'.repeat(40), { algorithms: ['HS256'] });
  expect(decoded).toMatchObject({ uid: lines[3].uid });
  expect(decoded.purpose).toBeUndefined();
  expect(users.map((u) => u.id)).toContain(lines[3].uid);
});

test('connections: one document per pair, and accepted pairs follow each other', () => {
  const connections = docs('connections');
  expect(connections.length).toBeGreaterThan(USERS);
  const users = new Map(docs('users').map((u) => [u.id, u]));
  const pairs = new Set();
  connections.forEach((c) => {
    expect(models.validateConnection(c)).toEqual([]);
    expect(['accepted', 'pending']).toContain(c.status);
    const key = [c.userId, c.connectedUserId].sort().join('|');
    expect(pairs.has(key)).toBe(false);
    pairs.add(key);
    const a = users.get(c.userId); const b = users.get(c.connectedUserId);
    if (c.status === 'accepted') {
      expect(typeof c.acceptedAt).toBe('string');
      expect(a.following).toContain(b.id);
      expect(b.following).toContain(a.id);
    } else {
      expect(a.following).not.toContain(b.id);
    }
  });
  expect(connections.some((c) => c.status === 'pending')).toBe(true);
});

test('saves: every place is in its circle\'s list, linked to a venue that exists, with a geohash', () => {
  const circles = new Map(docs('circles').map((c) => [c.id, c]));
  const venues = new Map(docs('globalPlaces').map((v) => [v.id, v]));
  const places = docs('places');
  expect(places.length).toBeGreaterThan(USERS * 3);
  expect(venues.size).toBe(6 * 40);
  places.forEach((place) => {
    expect(models.validatePlace(place)).toEqual([]);
    const circle = circles.get(place.circleId);
    expect(circle.places).toContain(place.id);      // the lists read places through this array
    expect(circle.owner).toBe(place.addedBy);
    expect(place.deletedAt).toBeNull();             // the count query asks for exactly null
    expect(typeof place.createdAt).toBe('string');
    const venue = venues.get(place.globalPlaceId);
    expect(venue.name).toBe(place.name);
    const [lng, lat] = place.location.coordinates;
    expect(place.geohash).toBe(geofire.geohashForLocation([lat, lng]));
    expect(venue.geohash).toBe(place.geohash);
  });
  circles.forEach((circle) => {
    expect(models.validateCircle(circle)).toEqual([]);
    expect(circle.placesCount).toBe(circle.places.length);
    expect(['public', 'myNetwork', 'private']).toContain(circle.privacy);
  });
  venues.forEach((venue) => {
    expect(venue.googlePlaceId).toBeNull();          // nothing may look it up at Google
    expect(venue.deduplicationKey).toMatch(/^manual:/);
    expect(venue.likes).toEqual([]);                 // a like updates these fields
    expect(venue.commentsCount).toBe(0);
    expect(Array.isArray(venue.searchTokens)).toBe(true);
  });
  // each person's circle order names their own circles
  docs('users').forEach((user) => user.circleOrder.forEach((id) => expect(circles.get(id).owner).toBe(user.id)));
});

test('activity rows carry a Firestore time and point at real places and circles', () => {
  const activities = docs('activities');
  expect(activities.length).toBeGreaterThan(0);
  const places = new Map(docs('places').map((p) => [p.id, p]));
  activities.forEach((row) => {
    expect(row.timestamp).toBeInstanceOf(admin.firestore.Timestamp); // the feed orders on it as a time
    expect(row.type).toBe('place_added');
    expect(places.get(row.targetId).circleId).toBe(row.circleId);
    expect(row.actorId).toBe(places.get(row.targetId).addedBy);
    expect(row.metadata.ownerOnly).toBe(false);
  });
});

test('conversations, messages, the bell and Moments are in the shapes the server reads', () => {
  const conversations = docs('conversations');
  expect(conversations.length).toBeGreaterThan(5);
  const messages = docs('messages');
  conversations.forEach((c) => {
    expect(models.validateConversation(c)).toEqual([]);
    expect(c.participants).toHaveLength(2);
    expect(typeof c.lastMessageTime).toBe('string');          // sorted as text
    expect(Object.keys(c.unreadCounts).sort()).toEqual([...c.participants].sort());
    const mine = messages.filter((m) => m.conversationId === c.id);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.map((m) => m.createdAt).sort().pop()).toBe(c.lastMessageTime);
    mine.forEach((m) => { expect(models.validateMessage(m)).toEqual([]); expect(c.participants).toContain(m.senderId); });
  });
  const bell = docs('notifications');
  expect(bell.length).toBeGreaterThan(USERS);
  bell.forEach((n) => { expect(models.validateNotification(n)).toEqual([]); expect(typeof n.read).toBe('boolean'); expect(n.archived).toBe(false); });
  expect(bell.some((n) => n.read === false)).toBe(true);
  docs('placeVideos').forEach((v) => {
    expect(v.uploadStatus).toBe('ready');
    expect(v.deletedAt).toBeNull();
    expect(['public', 'followers', 'network']).toContain(v.visibility);
    expect(v.thumbnailUrl).toMatch(/\.invalid\//);
  });
});

test('running it again resumes from the checkpoint and writes nothing new', async () => {
  const before = mockWrites.size;
  const lines = [];
  console.log.mockImplementation((line) => lines.push(String(line)));
  await require('../seed').main(['--project', PROJECT, '--users', String(USERS), '--env-file', path.join(dir, '.env.staging'), '--data-dir', dir, '--venues-per-city', '40', '--conversation-share', '0.6']);
  expect(mockWrites.size).toBe(before);
  expect(lines.filter((l) => /already done/.test(l)).length).toBeGreaterThanOrEqual(6);
});
