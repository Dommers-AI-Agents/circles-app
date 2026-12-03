// A shared circle opened in a browser lists the spots anyone may see, with
// public fields only (found 2026-12-03: the page always read "0 places").
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));

const { publicCirclePlaces } = require('../publicCirclePlaces');

const circle = { id: 'c1', owner: 'u1', privacy: 'public' };
const at = [-80.93, 35.46];

beforeEach(() => {
  for (const col of mockDb.collections.values()) col.store.docs.clear();
  mockDb.collection('globalPlaces').doc('g1').set({ name: 'Big Bass Cove', address: 'Huntersville, NC', category: 'outdoor',
    photos: [{ url: 'https://up/LakeNorman.jpg', uploadedByName: 'Prince Grobhelm · CC BY-SA 3.0 · Wikimedia Commons' }] });
  mockDb.collection('globalPlaces').doc('g4').set({ name: 'Held', approvalStatus: 'pending' });
  const save = (id, over) => mockDb.collection('places').doc(id).set({
    circleId: 'c1', addedBy: 'u1', name: id, location: { type: 'Point', coordinates: at }, createdAt: `2026-12-03T12:0${id.slice(1)}:00Z`, ...over });
  save('s1', { globalPlaceId: 'g1', privacy: 'followCircle', privateNotes: 'White spinnerbait off the point', publicNotes: 'Early mornings' });
  save('s2', { name: 'Secret Hole', privacy: 'private' });
  save('s3', { name: 'Old Spot', deletedAt: '2026-12-01T00:00:00Z' });
  save('s4', { name: 'Held', globalPlaceId: 'g4', privacy: 'followCircle' });
  save('s5', { name: 'Crappie Brush Pile', privacy: 'public', photos: ['https://mine.jpg'] });
  mockDb.collection('places').doc('x1').set({ circleId: 'other', addedBy: 'u1', name: 'Elsewhere', privacy: 'public' });
});

test('lists what a stranger may see, newest first, with public fields only', async () => {
  const places = await publicCirclePlaces(circle, null);
  expect(places.map((p) => p.name)).toEqual(['Crappie Brush Pile', 'Big Bass Cove']);
  expect(places[1]).toEqual({
    id: 's1', name: 'Big Bass Cove', address: 'Huntersville, NC', category: 'outdoor',
    photoUrl: 'https://up/LakeNorman.jpg', notes: 'Early mornings', location: { lat: 35.46, lng: -80.93 }
  });
  expect(places[0].photoUrl).toBe('https://mine.jpg');
  expect(JSON.stringify(places)).not.toMatch(/spinnerbait|privateNotes|addedBy/);
});

test('the saver sees their own private spot too', async () => {
  const names = (await publicCirclePlaces(circle, 'u1')).map((p) => p.name);
  expect(names).toContain('Secret Hole');
  expect(names).not.toContain('Old Spot');
});

test('the owner is named on the share page', async () => {
  const { ownerDisplayName } = require('../publicCirclePlaces');
  mockDb.collection('users').doc('u1').set({ displayName: 'Sam Carter', email: 'x@y.z' });
  expect(await ownerDisplayName('u1')).toBe('Sam Carter');
  expect(await ownerDisplayName('nobody')).toBeNull();
  expect(await ownerDisplayName(null)).toBeNull();
});
