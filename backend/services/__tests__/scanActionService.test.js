// Scan Actions (Wes, 2026-11-11): a QR that saves a place, a set of places,
// or hands a store to its owner. What may go in a QR, what a scanner sees,
// and that finishing one saves each place once.
const { FakeFirestore, FakeFieldValue } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  getFirestore: () => mockDb,
  getStorage: () => ({ bucket: () => ({}) }),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));

const { ScanActionService, normalizeCode, shareVerdict } = require('../scanActionService');

const put = (col, id, data) => mockDb.collection(col).doc(id).set(data);
const get = async (col, id) => (await mockDb.collection(col).doc(id).get()).data();
const NOW = Date.parse('2026-11-11T18:00:00Z');
const wes = { uid: 'wes', email: 'wes@example.com' };
const friend = { uid: 'friend', email: 'f@example.com' };
const ctxFor = (uid, connections = []) => ({ viewerId: uid, connections: new Set(connections), following: new Set(), innerCircleOwners: new Set(), innerCircleLists: new Map() });

let saves;
let approvals;
const makeService = (overrides = {}) => new ScanActionService({
  db: mockDb,
  now: () => NOW,
  buildViewerContext: async (uid) => ctxFor(uid),
  defaultCircle: async () => ({ id: 'friendFav' }),
  savePlace: async (user, body) => {
    saves.push({ user: user.uid, body });
    const dup = [...mockDb.rows('places').values()].find((p) => p.addedBy === user.uid && p.globalPlaceId === body.globalPlaceId && p.deletedAt === null);
    if (dup) return { status: 400, payload: { code: 'DUPLICATE_PLACE', existingPlaceId: 'old', existingCircleId: dup.circleId } };
    const id = `new_${saves.length}`;
    await put('places', id, { addedBy: user.uid, globalPlaceId: body.globalPlaceId, circleId: body.circleId, deletedAt: null });
    return { status: 201, payload: { place: { id } } };
  },
  approveClaim: async (claimId, approver) => { approvals.push({ claimId, approver }); return { data: { venueId: 'vNew' } }; },
  ...overrides
});

beforeEach(async () => {
  for (const name of ['places', 'circles', 'globalPlaces', 'scanActions', 'users', 'stickerVenues', 'venueClaimRequests']) mockDb.rows(name).clear();
  saves = [];
  approvals = [];
  await put('users', 'wes', { displayName: 'Wes', profilePicture: 'https://x/wes.jpg' });
  await put('circles', 'brunch', { owner: 'wes', privacy: 'public', name: 'Brunch' });
  await put('circles', 'secret', { owner: 'wes', privacy: 'private', name: 'Secret' });
  await put('globalPlaces', 'gOver', { name: 'Over Easy', address: '1 Main St, Chandler', category: 'restaurant', applePlaceId: 'I123', location: { type: 'Point', coordinates: [-111.84, 33.30] } });
  await put('globalPlaces', 'gCafe', { name: 'Cafe', address: '2 Main St', category: 'cafe', googlePlaceId: 'G1', location: { type: 'Point', coordinates: [-111.84, 33.31] } });
  await put('globalPlaces', 'gHome', { name: 'Mom’s house', address: '9 Elm St', category: 'other' });
  await put('globalPlaces', 'gPending', { name: 'New spot', address: '3 Main St', approvalStatus: 'pending', googlePlaceId: 'G2' });
  await put('places', 'sOver', { addedBy: 'wes', circleId: 'brunch', globalPlaceId: 'gOver', name: 'Over Easy', privateNotes: 'secret note', deletedAt: null, applePlaceId: 'I123' });
  await put('places', 'sCafe', { addedBy: 'wes', circleId: 'secret', globalPlaceId: 'gCafe', name: 'Cafe', deletedAt: null, googlePlaceId: 'G1' });
  await put('places', 'sHome', { addedBy: 'wes', circleId: 'secret', globalPlaceId: 'gHome', name: 'Mom’s house', deletedAt: null });
  await put('places', 'sHomePublic', { addedBy: 'wes', circleId: 'brunch', globalPlaceId: 'gHome', name: 'Mom’s house', deletedAt: null });
  await put('places', 'sPending', { addedBy: 'wes', circleId: 'brunch', globalPlaceId: 'gPending', name: 'New spot', deletedAt: null });
  await put('places', 'sOthers', { addedBy: 'stranger', circleId: 'theirs', globalPlaceId: 'gHome', name: 'Home', deletedAt: null, privacy: 'private' });
});

describe('codes', () => {
  test('codes are 8 easy-to-read characters; guide slugs are codes too', () => {
    expect(normalizeCode('ab7k2mqz')).toBe('AB7K2MQZ');
    expect(normalizeCode('AB0K2MQZ')).toBeNull(); // no zero
    expect(normalizeCode('Share-A-Place')).toBe('share-a-place');
    expect(normalizeCode('../etc')).toBeNull();
  });
});

describe('what may go in a QR', () => {
  test('a known business is shareable even from a private circle; a private home is not', async () => {
    const svc = makeService();
    const made = await svc.create(wes, { kind: 'placeSet', title: 'Brunch', saveIds: ['sOver', 'sCafe', 'sHome', 'sPending', 'sOthers'] });
    expect(made.places.map((p) => p.globalPlaceId)).toEqual(['gOver', 'gCafe']);
    expect(made.leftOutPrivate).toBe(1); // Mom's house in the private circle
    expect(made.leftOutHidden).toBe(2); // pending venue + someone else's private save
    expect(made.url).toMatch(/\/q\/[2-9A-Z]{8}$/);
    const stored = await get('scanActions', made.code);
    expect(JSON.stringify(stored)).not.toContain('secret note');
    expect(stored.expiresAt).toBe('2026-12-11T18:00:00.000Z');
  });

  test('a home saved in a public circle may go (its saver chose to show it)', () => {
    const verdict = shareVerdict({ save: { addedBy: 'wes', deletedAt: null }, circle: { owner: 'wes', privacy: 'public' }, venue: {}, creatorId: 'wes', ctx: ctxFor('wes') });
    expect(verdict).toBe('ok');
  });

  test('one private place alone says so', async () => {
    await expect(makeService().create(wes, { kind: 'place', saveId: 'sHome' })).rejects.toMatchObject({ status: 400, code: 'all_private' });
  });

  test('store setup codes are staff-only', async () => {
    await put('stickerVenues', 'v1', { venueName: 'Sal’s', globalPlaceId: 'gCafe' });
    await expect(makeService().create(wes, { kind: 'storeSetup', venueId: 'v1' })).rejects.toMatchObject({ status: 403 });
  });
});

describe('scanning', () => {
  test('the scanner sees the venue and which places they already have', async () => {
    const svc = makeService();
    const { code } = await svc.create(wes, { kind: 'placeSet', title: 'Brunch', saveIds: ['sOver', 'sCafe'] });
    await put('places', 'fCafe', { addedBy: 'friend', circleId: 'friendFav', globalPlaceId: 'gCafe', deletedAt: null });
    const seen = await svc.resolve(code.toLowerCase(), 'friend');
    expect(seen.creator.displayName).toBe('Wes');
    expect(seen.places).toHaveLength(2);
    expect(seen.places.find((p) => p.globalPlaceId === 'gCafe')).toMatchObject({ alreadySaved: true, savedPlaceId: 'fCafe' });
    expect(seen.places.find((p) => p.globalPlaceId === 'gOver')).toMatchObject({ alreadySaved: false, name: 'Over Easy', location: { lat: 33.30, lng: -111.84 } });
  });

  test('a venue held for approval after the QR was made drops out', async () => {
    const svc = makeService();
    const { code } = await svc.create(wes, { kind: 'placeSet', title: 'x', saveIds: ['sOver', 'sCafe'] });
    await mockDb.collection('globalPlaces').doc('gCafe').update({ approvalStatus: 'rejected' });
    const seen = await svc.resolve(code, null);
    expect(seen.places.map((p) => p.globalPlaceId)).toEqual(['gOver']);
  });

  test('guide codes resolve without a document', async () => {
    const seen = await makeService().resolve('see-widgets', null);
    expect(seen).toMatchObject({ kind: 'guide', guide: { appGuide: 'widgets' } });
    const store = await makeService().resolve('store-setup', null);
    expect(store).toMatchObject({ kind: 'storeSetup', guide: { appGuide: 'storeSetup' }, store: null });
  });
});

describe('finishing', () => {
  test('saves the picked places into the chosen circle, skipping ones already saved, crediting the creator', async () => {
    const svc = makeService();
    const { code } = await svc.create(wes, { kind: 'placeSet', title: 'Brunch', saveIds: ['sOver', 'sCafe'] });
    await put('places', 'fCafe', { addedBy: 'friend', circleId: 'friendFav', globalPlaceId: 'gCafe', deletedAt: null });
    const done = await svc.complete(code, friend, { circleId: 'friendBrunch', requestId: 'req-12345678' });
    expect(done.saved.map((s) => s.globalPlaceId)).toEqual(['gOver']);
    expect(done.alreadySaved.map((s) => s.globalPlaceId)).toEqual(['gCafe']);
    const body = saves[0].body;
    expect(body).toMatchObject({ circleId: 'friendBrunch', globalPlaceId: 'gOver', name: 'Over Easy', refUserId: 'wes', applePlaceId: 'I123',
      location: { type: 'Point', coordinates: [-111.84, 33.30] } });
    expect(body.clientSaveId).toMatch(/^scan-[0-9a-f]{40}$/);
    expect(body.privateNotes).toBeUndefined();
  });

  test('only the ticked places; no circle picked = the default (Want to Try)', async () => {
    const svc = makeService();
    const { code } = await svc.create(wes, { kind: 'placeSet', title: 'x', saveIds: ['sOver', 'sCafe'] });
    const done = await svc.complete(code, friend, { globalPlaceIds: ['gCafe'] });
    expect(done.circleId).toBe('friendFav');
    expect(saves.map((s) => s.body.globalPlaceId)).toEqual(['gCafe']);
  });

  test('an expired QR saves nothing', async () => {
    const { code } = await makeService().create(wes, { kind: 'place', saveId: 'sOver' });
    const later = makeService({ now: () => NOW + 31 * 24 * 60 * 60 * 1000 });
    await expect(later.complete(code, friend, {})).rejects.toMatchObject({ status: 410, code: 'expired' });
    expect(saves).toHaveLength(0);
  });
});

describe('store setup', () => {
  const staff = { uid: 'staff', email: 'staff@favcircles.com', isSuperUser: true };
  const owner = { uid: 'sal', email: 'sal@example.com', displayName: 'Sal' };

  test('the first redeemer gets a pre-approved claim; nobody else can use it', async () => {
    await put('stickerVenues', 'v1', { venueName: 'Sal’s', globalPlaceId: 'gCafe', placeAddress: '2 Main St' });
    const svc = makeService();
    const { code, expiresAt } = await svc.create(staff, { kind: 'storeSetup', venueId: 'v1' });
    expect(expiresAt).toBe('2026-11-25T18:00:00.000Z');

    const done = await svc.complete(code, owner, { contactName: 'Sal', contactPhone: '555' });
    expect(done).toMatchObject({ kind: 'storeSetup', venueId: 'vNew', alreadyRedeemed: false });
    expect(approvals).toEqual([{ claimId: 'v1_sal', approver: { approverId: 'staff', approverEmail: 'staff@favcircles.com' } }]);
    const claim = await get('venueClaimRequests', 'v1_sal');
    expect(claim).toMatchObject({ venueId: 'v1', userId: 'sal', preApprovedBy: 'staff', scanCode: code, contactPhone: '555' });

    expect(await svc.complete(code, owner, {})).toMatchObject({ alreadyRedeemed: true });
    await expect(svc.complete(code, friend, {})).rejects.toMatchObject({ status: 409, code: 'already_redeemed' });
    expect(approvals).toHaveLength(1);
  });

  test('a failed approval gives the code back', async () => {
    await put('stickerVenues', 'v1', { venueName: 'Sal’s' });
    const failing = makeService({ approveClaim: async () => { throw Object.assign(new Error('Venue already has an owner'), { status: 409, code: 'has_owner' }); } });
    const { code } = await failing.create(staff, { kind: 'storeSetup', venueId: 'v1' });
    await expect(failing.complete(code, owner, {})).rejects.toMatchObject({ code: 'has_owner' });
    expect((await get('scanActions', code)).redeemedBy).toBeNull();
  });

  test('an owned store can’t get a setup code', async () => {
    await put('stickerVenues', 'v1', { venueName: 'Sal’s', ownerUserId: 'someone' });
    await expect(makeService().create(staff, { kind: 'storeSetup', venueId: 'v1' })).rejects.toMatchObject({ status: 409, code: 'store_owned' });
  });
});

void FakeFieldValue;

describe('a place page showing the venue itself', () => {
  test('falls back to the venue id when the id names no save', async () => {
    const made = await makeService().create(wes, { kind: 'place', saveId: 'gCafe', globalPlaceId: 'gCafe' });
    expect(made.places.map((p) => p.globalPlaceId)).toEqual(['gCafe']);
  });

  test('never falls back past a private save', async () => {
    await expect(makeService().create(wes, { kind: 'place', saveId: 'sHome', globalPlaceId: 'gHome' }))
      .rejects.toMatchObject({ code: 'all_private' });
  });
});

describe('guide catalog', () => {
  test('every guide id is letters and hyphens and can never read as a made code', () => {
    const { SCAN_GUIDES } = require('../../config/scanGuides');
    for (const guide of SCAN_GUIDES) {
      expect(guide.id).toMatch(/^[a-z][a-z-]{2,39}$/);
      expect(/^[A-Z]{8}$/.test(guide.id.toUpperCase()) && !guide.id.includes('-')).toBe(false);
      expect(normalizeCode(guide.id)).toBe(guide.id);
    }
  });
});

describe('store owner welcome (2026-12-12)', () => {
  const staff = { uid: 'staff', email: 'staff@favcircles.com', isSuperUser: true };
  const owner = { uid: 'maria', email: 'maria@example.com', displayName: 'Maria Lopez' };
  const gallery = async () => ({ photoUrls: ['https://img/cover.jpg', 'https://img/2.jpg', 'http://insecure/3.jpg'] });

  test('a code made for Maria greets her by name with her store, photo, benefits and website', async () => {
    await put('users', 'staff', { displayName: 'Wes Sgroi' });
    await put('stickerVenues', 'v1', { venueName: 'Sal’s Bakery', globalPlaceId: 'gCafe', placeAddress: '2 Main St, Charlotte, NC 28202, USA', slug: 'sals-bakery', stats: { saves: 12 } });
    const svc = makeService({ venueGallery: gallery });
    const { code } = await svc.create(staff, { kind: 'storeSetup', venueId: 'v1', ownerName: '  Maria Lopez ' });
    expect((await get('scanActions', code)).ownerName).toBe('Maria Lopez');
    const seen = await svc.resolve(code, null);
    expect(seen.ownerIntro).toMatchObject({
      storeName: 'Sal’s Bakery',
      ownerFirstName: 'Maria',
      city: 'Charlotte',
      coverPhotoUrl: 'https://img/cover.jpg',
      hook: ['Maria,', 'this is for Sal’s Bakery.'],
      fromLine: 'Wes from FavCircles set this up for you.'
    });
    expect(seen.ownerIntro.photoUrls).toEqual(['https://img/cover.jpg', 'https://img/2.jpg']);
    expect(seen.ownerIntro.welcomeLine).toMatch(/^FavCircles is where people keep the places they love/);
    // Never a save count, even with 12 saves (2026-12-17)
    expect(seen.ownerIntro.welcomeLine).not.toMatch(/\d/);
    expect(seen.ownerIntro.websiteUrl).toMatch(/sals-bakery/);
    // The app leads; chatting is the option; the things stores often have come last as included
    expect(seen.ownerIntro.benefits[4]).toMatchObject({ kind: 'ai', title: 'Or set it all up by chatting' });
    expect(seen.ownerIntro.benefits[5].detail).toMatch(/sals-bakery.*already up.*Keep them/);
    // Friends saving and sharing lead; rewards and ordering are the extras (2026-12-16)
    expect(seen.ownerIntro.benefits.map((b) => b.kind)).toEqual(['map', 'share', 'reach', 'insights', 'ai', 'included']);
    // The outline the clip previews matches the app that will run it
    expect(seen.ownerIntro.appTour).toHaveLength(8);
    expect((await svc.resolve(code, null, { tourVersion: 2 })).ownerIntro.appTour).toContain('Turn on Business');
    // The owner pitch: no price, no circles
    const words = JSON.stringify(seen.ownerIntro);
    expect(words).not.toMatch(/\$|49\.99|free for|(?<!fav)circle/i);
  });

  test('no name, few saves, no venue yet: still a welcome, no count, no website', async () => {
    const svc = makeService({ venueGallery: async () => ({ photoUrls: [] }) });
    const { code } = await svc.create(staff, { kind: 'storeSetup', globalPlaceId: 'gOver' });
    const { ownerIntro } = await svc.resolve(code, null);
    expect(ownerIntro).toMatchObject({ storeName: 'Over Easy', ownerFirstName: null, hook: ['Over Easy,', 'this is yours.'], websiteUrl: null, coverPhotoUrl: null });
    expect(ownerIntro.welcomeLine).not.toMatch(/\d/);
  });

  test('redeeming answers with the store and its website', async () => {
    await put('stickerVenues', 'v1', { venueName: 'Sal’s Bakery', globalPlaceId: 'gCafe', slug: 'sals-bakery' });
    const svc = makeService({ approveClaim: async () => ({ data: { venueId: 'v1' } }) });
    const { code } = await svc.create(staff, { kind: 'storeSetup', venueId: 'v1', ownerName: 'Maria' });
    const done = await svc.complete(code, owner, {});
    expect(done).toMatchObject({ kind: 'storeSetup', venueId: 'v1', alreadyRedeemed: false, storeName: 'Sal’s Bakery' });
    expect(done.websiteUrl).toMatch(/sals-bakery/);
    expect(await svc.complete(code, owner, {})).toMatchObject({ alreadyRedeemed: true, storeName: 'Sal’s Bakery' });
  });

  test('a used code still names the store\'s window code, so a customer\'s tap saves the store', async () => {
    await put('stickerVenues', 'v1', { venueName: 'Sal’s Bakery', globalPlaceId: 'gCafe', windowCode: 'SALS01' });
    const svc = makeService({ approveClaim: async () => ({ data: { venueId: 'v1' } }), venueGallery: async () => ({ photoUrls: [] }) });
    const { code } = await svc.create(staff, { kind: 'storeSetup', venueId: 'v1' });
    await svc.complete(code, owner, {});
    const seen = await svc.resolve(code, 'someone');
    expect(seen.store).toMatchObject({ redeemed: true, redeemedByViewer: false, windowCode: 'SALS01', globalPlaceId: 'gCafe' });
  });

  test('STORE_OWNER_INTRO=0 leaves the old answer', async () => {
    await put('stickerVenues', 'v1', { venueName: 'Sal’s Bakery', globalPlaceId: 'gCafe' });
    const svc = makeService({ venueGallery: gallery });
    const { code } = await svc.create(staff, { kind: 'storeSetup', venueId: 'v1' });
    process.env.STORE_OWNER_INTRO = '0';
    try {
      expect((await svc.resolve(code, null)).ownerIntro).toBeUndefined();
    } finally {
      delete process.env.STORE_OWNER_INTRO;
    }
  });
});

describe('storeOwnerIntro words', () => {
  const { firstNameOf, cityOf, zipOf, spotOf } = require('../storeOwnerIntro');
  const { cleanGoals } = require('../storeOwnerGoals');
  test('the store\'s zip and spot for the clip\'s neighborhood step; goals are known ids only', () => {
    expect(zipOf('1617, S Tryon St, Charlotte, NC, 28203, United States')).toBe('28203');
    expect(zipOf('12345 Main St, Charlotte, NC 28202-1234, USA')).toBe('28202');
    expect(zipOf('Somewhere')).toBeNull();
    expect(spotOf({ location: { coordinates: [-80.86, 35.21] } })).toEqual({ lat: 35.21, lng: -80.86 });
    expect(spotOf({ location: { coordinates: [0, 0] } })).toBeNull();
    expect(cleanGoals(['wordOfMouth', 'x', 'topCustomers', 'topCustomers'])).toEqual(['topCustomers', 'wordOfMouth']);
    expect(cleanGoals('nope')).toEqual([]);
  });
  test('first names and cities', () => {
    expect(firstNameOf('José María')).toBe('José');
    expect(firstNameOf('  ')).toBeNull();
    expect(firstNameOf('X')).toBeNull();
    expect(cityOf('123 Main St, Charlotte, NC 28202, USA')).toBe('Charlotte');
    expect(cityOf('Somewhere')).toBeNull();
  });
});

describe('a code made for one owner (totems, 2026-12-12)', () => {
  const staff = { uid: 'staff', email: 'staff@favcircles.com', isSuperUser: true };
  const maria = { uid: 'maria', email: 'Maria@Example.com', displayName: 'Maria' };
  const customer = { uid: 'cust', email: 'someone@else.com', displayName: 'Cust' };

  test('never expires, never shows the email, and only Maria gets the store at once', async () => {
    await put('stickerVenues', 'v1', { venueName: 'Sal’s Bakery', globalPlaceId: 'gCafe' });
    const svc = makeService({ approveClaim: async (claimId, approver) => { approvals.push({ claimId, approver }); return { data: { venueId: 'v1' } }; } });
    const made = await svc.create(staff, { kind: 'storeSetup', venueId: 'v1', ownerName: 'Maria', ownerEmail: ' maria@example.com ' });
    expect(made.ownerMatch).toBe(true);
    expect(made.expiresAt).toBeNull();
    const seen = await svc.resolve(made.code, null);
    expect(JSON.stringify(seen)).not.toContain('maria@example.com');
    const later = makeService({ now: () => NOW + 400 * 24 * 60 * 60 * 1000, approveClaim: async () => ({ data: { venueId: 'v1' } }) });
    expect((await later.resolve(made.code, null)).expired).toBe(false);

    // A customer taps the totem: a claim for a person to check, nothing approved, code still open
    const theirs = await svc.complete(made.code, customer, {});
    expect(theirs).toMatchObject({ pending: true, venueId: null });
    expect(approvals).toHaveLength(0);
    expect(await get('venueClaimRequests', 'v1_cust')).toMatchObject({ status: 'pending', ownerMismatch: true });
    expect((await get('scanActions', made.code)).redeemedBy).toBeNull();

    // Maria's account exists but never confirmed that email (an instant sign-up
    // by anyone who typed it): a claim for a person to check, like a stranger
    // (security review 2026-12-18)
    await put('users', 'maria', { email: 'Maria@Example.com', emailUnverified: true });
    expect(await svc.complete(made.code, maria, {})).toMatchObject({ pending: true, venueId: null });
    expect(approvals).toHaveLength(0);
    expect((await get('scanActions', made.code)).redeemedBy).toBeNull();
    // An email only the sign-in token names, not the account, proves nothing either
    await put('users', 'cust', { email: 'someone@else.com', emailProvenAt: '2026-12-18T12:00:00.000Z' });
    expect(await svc.complete(made.code, { ...customer, email: 'maria@example.com' }, {})).toMatchObject({ pending: true });
    expect(approvals).toHaveLength(0);

    // Maria (any capitalization), email confirmed, gets it at once
    await put('users', 'maria', { email: 'Maria@Example.com', emailUnverified: false, emailProvenAt: '2026-12-18T12:00:00.000Z' });
    const hers = await svc.complete(made.code, maria, {});
    expect(hers).toMatchObject({ venueId: 'v1', alreadyRedeemed: false });
    expect(approvals).toHaveLength(1);
    await expect(svc.complete(made.code, customer, {})).rejects.toMatchObject({ status: 409 });
  });

  // Security review 2026-12-18: a phone number is typed into the profile by
  // its owner (PUT /api/auth/me) and never verified, so it approves nobody
  test('a phone number on the profile never wins the store: a claim a person checks; a bad contact is refused', async () => {
    await put('stickerVenues', 'v1', { venueName: 'Sal’s Bakery', globalPlaceId: 'gCafe' });
    await put('users', 'pat', { email: 'pat@x.com', emailProvenAt: '2026-12-18T12:00:00.000Z', phoneNumber: '+1 (704) 555-0100' });
    const svc = makeService({ approveClaim: async (claimId, approver) => { approvals.push({ claimId, approver }); return { data: { venueId: 'v1' } }; } });
    const made = await svc.create(staff, { kind: 'storeSetup', venueId: 'v1', ownerPhone: '704.555.0100' });
    expect(made.expiresAt).toBeNull();
    expect(await svc.complete(made.code, { uid: 'pat', email: 'pat@x.com', phoneNumber: '+1 (704) 555-0100' }, {})).toMatchObject({ pending: true, venueId: null });
    expect(approvals).toHaveLength(0);
    expect(await get('venueClaimRequests', 'v1_pat')).toMatchObject({ status: 'pending', ownerMismatch: true });
    expect((await get('scanActions', made.code)).redeemedBy).toBeNull();
    await expect(svc.create(staff, { kind: 'storeSetup', venueId: 'v1', ownerEmail: 'nope' })).rejects.toMatchObject({ code: 'invalid_email' });
  });

  test('without a contact it works as before: 14 days, first to redeem', async () => {
    await put('stickerVenues', 'v1', { venueName: 'Sal’s Bakery', globalPlaceId: 'gCafe' });
    const made = await makeService().create(staff, { kind: 'storeSetup', venueId: 'v1' });
    expect(made.ownerMatch).toBe(false);
    expect(made.expiresAt).toBe('2026-11-25T18:00:00.000Z');
  });
});

test('the coaster code sells first, then finds the store (2026-12-16)', async () => {
  const seen = await makeService().resolve('my-store', null);
  expect(seen).toMatchObject({ kind: 'storeSetup', store: null, ownerIntro: { findStore: true, claimButton: 'Find my store' } });
  expect(seen.ownerIntro.benefits[0].kind).toBe('map');
  expect(seen.ownerIntro.benefits[1].kind).toBe('share');
  expect(JSON.stringify(seen.ownerIntro)).not.toMatch(/\$|49\.99|free for 3|(?<!fav)circle/i);
});

test('a shop gets products, a café a menu, everywhere in the pitch (2026-12-17)', async () => {
  const { offeringsWord } = require('../storeAISetup');
  expect(offeringsWord('retail')).toBe('products');
  expect(offeringsWord('cafe')).toBe('menu');
  expect(offeringsWord('other')).toBe('menu or products');
  await put('stickerVenues', 'vShop', { venueName: 'Abercrombie & Fitch', globalPlaceId: 'gCafe', category: 'retail' });
  const staff = { uid: 'staff', email: 'staff@favcircles.com', isSuperUser: true };
  const svc = makeService({ venueGallery: async () => ({ photoUrls: [] }) });
  const { code } = await svc.create(staff, { kind: 'storeSetup', venueId: 'vShop' });
  const { ownerIntro } = await svc.resolve(code, null);
  expect(ownerIntro.offerings).toBe('products');
  expect(ownerIntro.aiPrompt).toMatch(/my products, my website/);
  expect(JSON.stringify(ownerIntro.benefits)).not.toMatch(/menu/);
});
