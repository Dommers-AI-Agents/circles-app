// Wes, 2026-11-28: the App Clip's welcome says "Joining <store>'s rewards
// shares your name and email with <store>" under its button; tapping it is
// the claim-by-name consent, sent with the first scan (shareWithStore: true).
jest.mock('../../../config/firebase', () => ({ getFirestore: () => ({}) }));
const mockShare = jest.fn(async () => {});
jest.mock('../../../services/storeCustomers', () => ({ shareWithStore: (...a) => mockShare(...a) }));
jest.mock('../../../services/storeWelcomeEmailService', () => ({ maybeSendAfterScan: async () => ({ sent: false }) }));
jest.mock('../../../services/rewardService', () => ({
  findVenueByCode: async () => ({ venueId: 'v1', venueName: 'Sal', kind: 'window', offers: [], windowCode: 'WIN123' }),
  awardStickerSave: async () => ({ awarded: true, points: 25 }),
  getBalance: async () => ({ rewardPoints: 25, venueBalances: [{ venueId: 'v1', points: 25 }] }),
  effectiveEarnRate: () => 25,
  effectiveSavePoints: () => 25,
  incrementVenueStats: () => {},
  activeAnnouncements: () => []
}));
let mockLive = true;
jest.mock('../../../services/ownerSubscriptionService', () => ({
  isVenueLoyaltyActive: async () => mockLive,
  registerScanEarns: async () => ({ earns: true, demo: false, status: {} }),
  loyaltyNeverStarted: async () => false
}));
jest.mock('../../../services/clipStoreSave', () => ({ saveStoreForClip: async () => ({ saved: true }) }));
jest.mock('../../../services/ownSaveOfVenue', () => ({ findOwnSaveOfStore: async () => null }));
jest.mock('../../../services/scanAttempts', () => ({ recordScanAttempt: async () => {} }));
jest.mock('../../../services/nearbyEventsService', () => ({}));
jest.mock('../../../services/liveVenues', () => ({ listLiveVenues: async () => [] }));
jest.mock('../../../services/wallet/walletPassService', () => ({ isInWallet: async () => false }));
const { scan } = require('../rewardScanController');

const run = async (body) => {
  let out;
  const res = { status() { return this; }, json(b) { out = b; return this; } };
  await scan({ user: { uid: 'u1' }, body }, res);
  return out;
};

beforeEach(() => { mockShare.mockClear(); mockLive = true; });

test('joining from the welcome shares with the store', async () => {
  const out = await run({ code: 'WIN123', save: true, shareWithStore: true });
  expect(out.success).toBe(true);
  expect(mockShare).toHaveBeenCalledWith('u1', expect.objectContaining({ venueId: 'v1' }));
});

test('no consent sent: nothing shared', async () => {
  await run({ code: 'WIN123', save: true });
  expect(mockShare).not.toHaveBeenCalled();
});

test('rewards not live: nothing shared, even with the flag', async () => {
  mockLive = false;
  await run({ code: 'WIN123', save: true, shareWithStore: true });
  expect(mockShare).not.toHaveBeenCalled();
});
