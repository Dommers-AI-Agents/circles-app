// A place no map source knows waits for the admin, its saves private; approve
// gives the saves their privacy back (Wes, 2026-11-05).
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  getFirestore: () => mockDb,
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));
jest.mock('firebase-admin', () => ({ firestore: { FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue } }));

const approval = require('../placeApproval');

beforeEach(() => {
  for (const col of mockDb.collections.values()) col.store.docs.clear();
});

test('needsApproval: only saves no Google listing or Apple place backs', () => {
  expect(approval.needsApproval({ name: "Dad's House" })).toBe(true);
  expect(approval.needsApproval({ googlePlaceId: 'ChIJaddr', googleTypes: ['premise', 'street_address'] })).toBe(true);
  expect(approval.needsApproval({ googlePlaceId: 'ChIJbar', googleTypes: ['bar', 'establishment'] })).toBe(false);
  expect(approval.needsApproval({ applePoiCategory: 'MKPOICategoryCafe' })).toBe(false);
  expect(approval.needsApproval({ applePlaceId: 'I123' })).toBe(false);
  // An Apple Maps POI pick with no category and no identifier (older iOS) still counts
  expect(approval.needsApproval({ appleMatched: true })).toBe(false);
  expect(approval.needsApproval({ appleMatched: 'yes' })).toBe(true);
});

test('a minted unknown place waits, its save turns private, the admin is told; approve restores', async () => {
  mockDb.collection('globalPlaces').doc('v1').set({ name: "Dad's House", address: '1 Main St' });
  mockDb.collection('places').doc('s1').set({ name: "Dad's House", privacy: 'public', addedBy: 'u1', globalPlaceId: 'v1' });
  const alertAdmin = jest.fn();
  const saveDoc = await mockDb.collection('places').doc('s1').get();
  expect(await approval.onSaveLinked({ saveDoc, venueId: 'v1', venue: {}, minted: true }, { alertAdmin })).toBe('pending');
  expect((await mockDb.collection('globalPlaces').doc('v1').get()).data().approvalStatus).toBe('pending');
  expect((await mockDb.collection('places').doc('s1').get()).data()).toMatchObject({ privacy: 'private', privacyBeforeApproval: 'public' });
  expect(alertAdmin).toHaveBeenCalledTimes(1);
  expect(approval.isHiddenVenue((await mockDb.collection('globalPlaces').doc('v1').get()).data())).toBe(true);

  const pending = await approval.listPending();
  expect(pending.map((p) => p.id)).toEqual(['v1']);

  await approval.decide('v1', 'approved', 'admin');
  const save = (await mockDb.collection('places').doc('s1').get()).data();
  expect(save.privacy).toBe('public');
  expect(save.privacyBeforeApproval).toBeUndefined();
  await expect(approval.decide('v1', 'approved', 'admin')).rejects.toMatchObject({ status: 409 });
});

test('a known business is never held; a second save of a waiting place is held private', async () => {
  mockDb.collection('places').doc('s2').set({ name: 'Cafe', privacy: 'public', applePoiCategory: 'MKPOICategoryCafe' });
  const biz = await mockDb.collection('places').doc('s2').get();
  expect(await approval.onSaveLinked({ saveDoc: biz, venueId: 'v2', venue: {}, minted: true }, { alertAdmin: jest.fn() })).toBeNull();

  mockDb.collection('places').doc('s3').set({ name: "Dad's House", privacy: 'connections' });
  const second = await mockDb.collection('places').doc('s3').get();
  expect(await approval.onSaveLinked({ saveDoc: second, venueId: 'v1', venue: { approvalStatus: 'pending' }, minted: false })).toBe('held');
  expect((await mockDb.collection('places').doc('s3').get()).data()).toMatchObject({ privacy: 'private', privacyBeforeApproval: 'connections' });
});

// Wes, 2026-12-03: "I shouldn't have to approve pin drops... flag me to review
// the place but not need to approve before it's public."
test('a dropped pin is live at once and only flagged for review; reject still hides it', async () => {
  mockDb.collection('globalPlaces').doc('v9').set({ name: 'Big Bass Cove', address: 'Huntersville, NC' });
  mockDb.collection('places').doc('s9').set({ name: 'Big Bass Cove', privacy: 'public', addedBy: 'u1', globalPlaceId: 'v9', pinDropped: true });
  const alertAdmin = jest.fn();
  const attachPublicPhoto = jest.fn().mockResolvedValue(null);
  const saveDoc = await mockDb.collection('places').doc('s9').get();
  expect(await approval.onSaveLinked({ saveDoc, venueId: 'v9', venue: {}, minted: true }, { alertAdmin, attachPublicPhoto })).toBe('review');
  expect(attachPublicPhoto).toHaveBeenCalledWith('v9', expect.objectContaining({ name: 'Big Bass Cove' }));

  const venue = (await mockDb.collection('globalPlaces').doc('v9').get()).data();
  expect(venue.approvalStatus).toBeUndefined();
  expect(venue.reviewStatus).toBe('toReview');
  expect(approval.isHiddenVenue(venue)).toBe(false);
  expect((await mockDb.collection('places').doc('s9').get()).data().privacy).toBe('public');
  expect(alertAdmin).toHaveBeenCalledWith(expect.objectContaining({ title: 'Pin to review: Big Bass Cove' }));

  // A second saver of a live pin is not held
  mockDb.collection('places').doc('s10').set({ name: 'Big Bass Cove', privacy: 'public', globalPlaceId: 'v9' });
  const second = await mockDb.collection('places').doc('s10').get();
  expect(await approval.onSaveLinked({ saveDoc: second, venueId: 'v9', venue, minted: false })).toBeNull();

  const queue = await approval.listPending();
  expect(queue).toEqual([expect.objectContaining({ id: 'v9', review: true })]);

  // Looks good: nothing changes but the flag
  expect(await approval.decide('v9', 'approved', 'admin')).toMatchObject({ approvalStatus: 'approved' });
  expect((await mockDb.collection('globalPlaces').doc('v9').get()).data().reviewStatus).toBe('reviewed');
  expect(await approval.listPending()).toEqual([]);
});

test('rejecting a dropped pin hides it and holds its saves private', async () => {
  mockDb.collection('globalPlaces').doc('v11').set({ name: 'Not a place', reviewStatus: 'toReview' });
  mockDb.collection('places').doc('s11').set({ name: 'Not a place', privacy: 'public', globalPlaceId: 'v11' });
  expect(await approval.decide('v11', 'rejected', 'admin')).toMatchObject({ approvalStatus: 'rejected' });
  expect(approval.isHiddenVenue((await mockDb.collection('globalPlaces').doc('v11').get()).data())).toBe(true);
  expect((await mockDb.collection('places').doc('s11').get()).data()).toMatchObject({ privacy: 'private', privacyBeforeApproval: 'public' });
});

test('a hand-typed street address still waits for approval (no pinDropped)', async () => {
  mockDb.collection('globalPlaces').doc('v12').set({ name: '300 East' });
  mockDb.collection('places').doc('s12').set({ name: '300 East', privacy: 'public', pinDropped: false });
  const saveDoc = await mockDb.collection('places').doc('s12').get();
  expect(await approval.onSaveLinked({ saveDoc, venueId: 'v12', venue: {}, minted: true }, { alertAdmin: jest.fn() })).toBe('pending');
});

// A pin only its saver (or a non-public circle) can see stays out of the
// catalog for everyone else: no review, no alert, the save untouched.
test('a dropped pin saved private, or in a circle that is not public, is personal', async () => {
  mockDb.collection('circles').doc('cPriv').set({ name: 'Family', privacy: 'private' });
  mockDb.collection('circles').doc('cPub').set({ name: 'Spots', privacy: 'public' });
  const cases = [
    ['s20', { privacy: 'private', circleId: 'cPub' }, 'personal'],
    ['s21', { privacy: 'followCircle', circleId: 'cPriv' }, 'personal'],
    ['s22', { privacy: 'innerCircle', circleId: 'cPub' }, 'personal'],
    ['s23', { privacy: 'followCircle', circleId: 'cPub' }, 'review'],
    ['s24', { privacy: 'public', circleId: 'cPriv' }, 'review']
  ];
  for (const [id, over, expected] of cases) {
    const v = `v_${id}`;
    mockDb.collection('globalPlaces').doc(v).set({ name: "Dad's House" });
    mockDb.collection('places').doc(id).set({ name: "Dad's House", addedBy: 'u1', globalPlaceId: v, pinDropped: true, ...over });
    const alertAdmin = jest.fn();
    const saveDoc = await mockDb.collection('places').doc(id).get();
    const result = await approval.onSaveLinked({ saveDoc, venueId: v, venue: {}, minted: true },
      { alertAdmin, attachPublicPhoto: jest.fn().mockResolvedValue(null) });
    expect([id, result]).toEqual([id, expected]);
    const venue = (await mockDb.collection('globalPlaces').doc(v).get()).data();
    if (expected === 'personal') {
      expect(approval.isHiddenVenue(venue)).toBe(true);
      expect(approval.isHeldVenue(venue)).toBe(false);
      expect(alertAdmin).not.toHaveBeenCalled();
      expect((await mockDb.collection('places').doc(id).get()).data().privacy).toBe(over.privacy);
    } else {
      expect(approval.isHiddenVenue(venue)).toBe(false);
    }
  }
  expect((await approval.listPending()).map((p) => p.id).sort()).toEqual(['v_s23', 'v_s24']);
});

// A pin on a house (address starts with a house number) is an address:
// it still waits for approval (Wes, 2026-11-05). Lake/trail spots don't.
test('isOpenSpotPin: open-ground spots yes, house pins and street lines no', () => {
  expect(approval.isOpenSpotPin({ pinDropped: true, name: 'Big Bass Cove', address: 'Huntersville, NC, United States' })).toBe(true);
  expect(approval.isOpenSpotPin({ pinDropped: true, name: "Dad's House", address: '3212, Shafto Rd, Huntersville, NC, 28078' })).toBe(false);
  expect(approval.isOpenSpotPin({ pinDropped: true, name: 'Home', address: '116 W Catherine St, Charlotte, NC' })).toBe(false);
  expect(approval.isOpenSpotPin({ pinDropped: true, name: '116 W Catherine St', address: 'W Catherine St, Charlotte' })).toBe(true);
  expect(approval.isOpenSpotPin({ name: 'Big Bass Cove', address: 'Huntersville, NC' })).toBe(false);
});

test('a dropped pin on a house still waits for approval', async () => {
  mockDb.collection('globalPlaces').doc('v30').set({ name: "Dad's House" });
  mockDb.collection('places').doc('s30').set({ name: "Dad's House", privacy: 'public', addedBy: 'u1', pinDropped: true,
    address: '3212, Shafto Rd, Huntersville, NC, 28078' });
  const saveDoc = await mockDb.collection('places').doc('s30').get();
  expect(await approval.onSaveLinked({ saveDoc, venueId: 'v30', venue: {}, minted: true }, { alertAdmin: jest.fn() })).toBe('pending');
});
