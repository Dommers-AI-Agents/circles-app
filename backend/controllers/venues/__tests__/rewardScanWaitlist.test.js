// A scan of the store's window or register code lets someone join its line
// for the next hour (Wes, 2026-12-04). A location check that fails never
// stops them; what it said is kept for the host. The scan's answer carries
// the store's waitlist so the app can ask right away.
jest.mock('../../../config/firebase', () => ({ getFirestore: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ data: () => ({}) }) }) }) }) }));
const mockStamp = jest.fn(async () => {});
jest.mock('../../../services/waitlistPresence', () => ({ recordScan: (...a) => mockStamp(...a) }));
const mockMine = jest.fn(async () => null);
jest.mock('../../../services/waitlistService', () => ({
  settingsOf: (v) => ({ enabled: !!(v.waitlist && v.waitlist.enabled), quoteMinutes: 20 }),
  mine: (...a) => mockMine(...a)
}));
jest.mock('../../../services/scanAttempts', () => ({ recordScanAttempt: async () => {} }));
let mockVenue;
jest.mock('../../../services/rewardService', () => ({
  findVenueByCode: async () => mockVenue,
  awardVenueVisit: async () => ({ awarded: true, points: 25 }),
  getBalance: async () => ({ rewardPoints: 0, venueBalances: [] }),
  effectiveEarnRate: () => 25,
  effectiveSavePoints: () => 0,
  incrementVenueStats: () => {},
  activeAnnouncements: () => []
}));
jest.mock('../../../services/ownerSubscriptionService', () => ({
  registerScanEarns: async () => ({ earns: true, demo: false, status: {} }),
  loyaltyNeverStarted: async () => false,
  isVenueBusinessLive: async () => true,
  isVenueLoyaltyActive: async () => false
}));
jest.mock('../../../services/wallet/walletPassService', () => ({ isInWallet: async () => false }));
jest.mock('../../../services/ownSaveOfVenue', () => ({ findOwnSaveOfStore: async () => null }));
jest.mock('../../../services/nearbyEventsService', () => ({}));
jest.mock('../../../services/liveVenues', () => ({ listLiveVenues: async () => [] }));
const { scan } = require('../rewardScanController');

const run = async (body) => {
  let out;
  const res = { status() { return this; }, json(b) { out = b; return this; } };
  await scan({ user: { uid: 'u1' }, body }, res);
  return out;
};
const atStore = { latitude: 35.2162, longitude: -80.858, accuracy: 30 };
const farAway = { latitude: 35.27, longitude: -80.858, accuracy: 10 };

beforeEach(() => {
  mockStamp.mockClear(); mockMine.mockClear();
  mockVenue = { venueId: 'v1', venueName: 'Test Bakery', kind: 'register', offers: [], location: { lat: 35.2161, lng: -80.858 },
    waitlist: { enabled: true, quoteMinutes: 20 } };
});

test('a register scan at the store stamps presence and offers the line', async () => {
  const out = await run({ code: 'REG001', location: atStore });
  expect(mockStamp).toHaveBeenCalledWith('v1', 'u1', { location: 'near' });
  expect(out.data.waitlist).toEqual({ enabled: true, quoteMinutes: 20, canJoin: true });
  expect(out.data.myWaitlist).toBeNull();
});

test('a scan whose location check fails still lets them join, marked far for the host', async () => {
  const out = await run({ code: 'REG001', location: farAway });
  expect(mockStamp).toHaveBeenCalledWith('v1', 'u1', { location: 'far' });
  expect(out.data.waitlist).toMatchObject({ canJoin: true });
  mockStamp.mockClear();
  mockVenue.kind = 'window';
  const windowOut = await run({ code: 'WIN001', atStore: false });
  expect(mockStamp).toHaveBeenCalledWith('v1', 'u1', { location: 'far' });
  expect(windowOut.data.waitlist).toMatchObject({ canJoin: true });
});

test('someone already in line gets their spot back with the scan', async () => {
  mockMine.mockResolvedValueOnce({ entryId: 'e1', status: 'waiting', position: 2 });
  const out = await run({ code: 'REG001' });
  expect(out.data.myWaitlist).toMatchObject({ entryId: 'e1', position: 2 });
});

test('a store not taking a waitlist: the scan still stamps, nothing offered', async () => {
  mockVenue.waitlist = { enabled: false };
  const out = await run({ code: 'REG001' });
  expect(mockStamp).toHaveBeenCalled();
  expect(out.data.waitlist).toBeUndefined();
});

test('a window scan stamps and offers the line too', async () => {
  mockVenue.kind = 'window';
  const out = await run({ code: 'WIN001' });
  expect(mockStamp).toHaveBeenCalledWith('v1', 'u1', { location: 'unknown' });
  expect(out.data).toMatchObject({ kind: 'window', waitlist: { canJoin: true } });
});
