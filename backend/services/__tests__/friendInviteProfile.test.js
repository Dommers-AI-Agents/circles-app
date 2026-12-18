// A friend's card opened in the App Clip (2026-12-03): before sign-in only
// what the /connect page shows anyone; after connecting, their circles and
// places by the normal visibility rules.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));
const mockCtx = { connections: new Set(), following: new Set(), innerCircleGrantors: new Set() };
jest.mock('../viewerContext', () => ({ buildViewerContext: async () => mockCtx }));
jest.mock('../profilePrivacy', () => ({ isPrivateProfile: () => false, isPrivate: () => false, ready: async () => new Set() }));

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const { signInviteToken } = require('../connectionRequestPolicy');
const { invitePreview, friendProfile, firstNameOf } = require('../friendInviteProfile');

beforeEach(() => {
  for (const col of mockDb.collections.values()) col.store.docs.clear();
  mockCtx.connections = new Set();
  mockDb.collection('users').doc('wes1').set({ displayName: 'Wes Sgroi', profilePicture: 'https://p/wes.jpg', placesCount: 3, circlesCount: 2,
    email: 'secret@example.com', phoneNumber: '555' });
  mockDb.collection('users').doc('gone').set({ displayName: 'Gone', active: false });
  mockDb.collection('circles').doc('c1').set({ owner: 'wes1', name: 'Coffee', privacy: 'public', coverImage: 'https://c/1.jpg' });
  mockDb.collection('circles').doc('c2').set({ owner: 'wes1', name: 'Friends only', privacy: 'myNetwork' });
  mockDb.collection('circles').doc('c3').set({ owner: 'wes1', name: 'Mine', privacy: 'private' });
  const save = (id, over) => mockDb.collection('places').doc(id).set({ addedBy: 'wes1', name: id, privacy: 'followCircle',
    createdAt: `2026-12-0${id.slice(1)}T12:00:00Z`, privateNotes: 'never leaves', ...over });
  save('p1', { circleId: 'c1', publicNotes: 'Get the cortado' });
  save('p2', { circleId: 'c2' });
  save('p3', { circleId: 'c3' });
  save('p4', { circleId: 'c1', deletedAt: '2026-12-02T00:00:00Z' });
});

test('the card before sign-in: name, photo, counts, and whether the invite is genuine', async () => {
  const good = await invitePreview('wes1', signInviteToken('wes1'));
  expect(good).toEqual({ userId: 'wes1', displayName: 'Wes Sgroi', firstName: 'Wes', profilePicture: 'https://p/wes.jpg',
    placesCount: 3, circlesCount: 2, profilePrivate: false, inviteValid: true });
  expect((await invitePreview('wes1', 'x'.repeat(32))).inviteValid).toBe(false);
  expect((await invitePreview('wes1', undefined)).inviteValid).toBe(false);
  expect(JSON.stringify(good)).not.toContain('secret@');
});

test('nobody there, or a closed account: no card', async () => {
  expect(await invitePreview('nobody', '')).toBeNull();
  expect(await invitePreview('gone', '')).toBeNull();
  expect(await invitePreview('../../etc', '')).toBeNull();
});

test('a new account not yet connected sees only the public circle', async () => {
  const profile = await friendProfile('wes1', 'new1');
  expect(profile.circles.map((c) => c.name)).toEqual(['Coffee']);
  expect(profile.places.map((p) => p.name)).toEqual(['p1']);
  expect(profile.places[0]).toMatchObject({ notes: 'Get the cortado', circleName: 'Coffee' });
  expect(JSON.stringify(profile)).not.toContain('never leaves');
  expect(JSON.stringify(profile)).not.toContain('secret@');
});

test('once connected, the circle kept for their network shows too; private never does', async () => {
  mockCtx.connections = new Set(['wes1']);
  const profile = await friendProfile('wes1', 'new1');
  expect(profile.places.map((p) => p.name)).toEqual(['p2', 'p1']);
  expect(profile.circles.map((c) => c.name).sort()).toEqual(['Coffee', 'Friends only']);
  expect(profile.placesTotal).toBe(2);
});

test('scanning your own card says so', async () => {
  expect((await friendProfile('wes1', 'wes1')).self).toBe(true);
});

test('first names', () => {
  expect(firstNameOf({ firstName: ' Ana ' })).toBe('Ana');
  expect(firstNameOf({ displayName: 'Prince Grobhelm' })).toBe('Prince');
  expect(firstNameOf({})).toBeNull();
});

// Security audit 2026-12-18: a private profile by its bare id shows the
// first name and photo only; the owner's signed invite shows the whole card.
test('a private profile opened without a genuine invite: first name and photo, counts at zero', async () => {
  mockDb.collection('users').doc('wes1').set({ displayName: 'Wes Sgroi', profilePicture: 'https://p/wes.jpg', placesCount: 3, circlesCount: 2, profilePrivate: true });
  for (const token of [undefined, '', 'x'.repeat(32), 'coin:NOPE']) {
    expect(await invitePreview('wes1', token)).toEqual({ userId: 'wes1', displayName: 'Wes', firstName: 'Wes', profilePicture: 'https://p/wes.jpg',
      placesCount: 0, circlesCount: 0, profilePrivate: true, inviteValid: false });
  }
  expect(await invitePreview('wes1', signInviteToken('wes1'))).toEqual({ userId: 'wes1', displayName: 'Wes Sgroi', firstName: 'Wes',
    profilePicture: 'https://p/wes.jpg', placesCount: 3, circlesCount: 2, profilePrivate: true, inviteValid: true });
  // No name at all: the clip's decoder still gets a displayName
  mockDb.collection('users').doc('anon').set({ profilePrivate: true });
  expect((await invitePreview('anon', '')).displayName).toBe('Your friend');
});

test('a public profile by its bare id is unchanged', async () => {
  expect(await invitePreview('wes1', undefined)).toEqual({ userId: 'wes1', displayName: 'Wes Sgroi', firstName: 'Wes', profilePicture: 'https://p/wes.jpg',
    placesCount: 3, circlesCount: 2, profilePrivate: false, inviteValid: false });
});
