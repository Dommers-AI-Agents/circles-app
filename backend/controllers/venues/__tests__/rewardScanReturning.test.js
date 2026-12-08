// What a scan tells a returning customer (Wes, 2026-12-08): their visit
// count, what the store is saying now, their save (for the rating prompt)
// and the store's bonus inside the points.
jest.mock('../../../config/firebase', () => ({ getFirestore: () => ({}) }));
let mockKind = 'register';
let mockLive = true;
let mockSave = null;
let mockVisit = { awarded: true, points: 75, bonus: 50 };
jest.mock('../../../services/storeCoupons', () => ({ claim: async () => null, issueTicket: async () => null }));
jest.mock('../../../services/storeWelcomeEmailService', () => ({ maybeSendAfterScan: async () => ({}) }));
jest.mock('../../../services/rewardService', () => ({
  findVenueByCode: async () => ({
    venueId: 'v1', venueName: 'Port Coffee', kind: mockKind, offers: [],
    announcements: [{ title: 'Pumpkin latte is back', message: 'Through December.' }]
  }),
  activeAnnouncements: (venue) => venue.announcements,
  awardStickerSave: async () => ({ awarded: false }),
  awardVenueVisit: async () => mockVisit,
  getBalance: async () => ({ rewardPoints: 300, venueBalances: [{ venueId: 'v1', points: 300 }], visitsByVenue: { v1: 12 } }),
  effectiveEarnRate: () => 25,
  effectiveSavePoints: () => 25,
  incrementVenueStats: () => {},
  stickerUrl: (code) => `https://api.favcircles.com/s/${code}`
}));
jest.mock('../../../services/ownerSubscriptionService', () => ({
  isVenueLoyaltyActive: async () => mockLive,
  registerScanEarns: async () => ({ earns: true, demo: false, status: { reason: 'paid' } }),
  loyaltyNeverStarted: async () => false
}));
jest.mock('../../../services/clipStoreSave', () => ({ saveStoreForClip: async () => ({ saved: true }) }));
jest.mock('../../../services/ownSaveOfVenue', () => ({ findOwnSaveOfStore: async () => mockSave }));
jest.mock('../../../services/scanAttempts', () => ({ recordScanAttempt: async () => {} }));
jest.mock('../../../services/nearbyEventsService', () => ({}));
jest.mock('../../../services/liveVenues', () => ({ listLiveVenues: async () => [] }));
jest.mock('../../../services/wallet/walletPassService', () => ({ isInWallet: async () => false }));
const { scan } = require('../rewardScanController');

const run = async (body) => {
  let out;
  const res = { status() { return this; }, json(b) { out = b; return this; } };
  await scan({ user: { uid: 'u1' }, body }, res);
  return out.data;
};

beforeEach(() => {
  mockKind = 'register'; mockLive = true; mockSave = null;
  mockVisit = { awarded: true, points: 75, bonus: 50 };
});

test('a register scan carries the visit count, the special, and the bonus inside the points', async () => {
  const data = await run({ code: 'REG123' });
  expect(data.visits).toBe(12);
  expect(data.visitLine).toBe('Visit 12');
  expect(data.specialLine).toBe('Now at Port Coffee: Pumpkin latte is back');
  expect(data.special).toEqual({ title: 'Pumpkin latte is back', message: 'Through December.', event: false });
  expect(data.awarded).toEqual({ type: 'venue_visit', points: 75, bonus: 50 });
});

test('no bonus, no bonus field', async () => {
  mockVisit = { awarded: true, points: 25 };
  expect((await run({ code: 'REG123' })).awarded).toEqual({ type: 'venue_visit', points: 25 });
});

test('a register scan at a saved store carries the save, so the app can ask for a rating', async () => {
  mockSave = { id: 'p9', data: () => ({ circleId: 'c2' }) };
  const data = await run({ code: 'REG123' });
  expect(data.alreadySaved).toBe(true);
  expect(data.savedPlace).toEqual({ placeId: 'p9', circleId: 'c2' });
});

test('a window scan carries the count and the special where rewards are live', async () => {
  mockKind = 'window';
  const data = await run({ code: 'WIN123' });
  expect(data.visits).toBe(12);
  expect(data.special.title).toBe('Pumpkin latte is back');
});

test('no special where the store\'s rewards are not live (the store page\'s rule)', async () => {
  mockKind = 'window'; mockLive = false;
  expect((await run({ code: 'WIN123' })).special).toBeNull();
});
