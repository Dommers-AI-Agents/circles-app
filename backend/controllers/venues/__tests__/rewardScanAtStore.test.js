// A register scan the App Clip's location check says is away from the store
// earns no visit points (2026-10-31); missing atStore changes nothing. The
// app's own fix does the same (2026-11-02); location off still earns, marked.
// Scans that earn nothing are logged for the owner's Activity (2026-11-03).
jest.mock('../../../config/firebase', () => ({ getFirestore: () => ({}) }));
const mockAward = jest.fn(async () => ({ awarded: true, points: 25 }));
const mockAttempt = jest.fn(async () => {});
jest.mock('../../../services/scanAttempts', () => ({ recordScanAttempt: (...a) => mockAttempt(...a) }));
jest.mock('../../../services/rewardService', () => ({
  findVenueByCode: async () => ({ venueId: 'v1', venueName: 'Test Bakery', kind: 'register', offers: [], location: { lat: 35.2161, lng: -80.858 } }),
  awardVenueVisit: (...a) => mockAward(...a),
  getBalance: async () => ({ rewardPoints: 0, venueBalances: [] }),
  effectiveEarnRate: () => 25,
  effectiveSavePoints: () => 0,
  incrementVenueStats: () => {},
  activeAnnouncements: () => []
}));
jest.mock('../../../services/ownerSubscriptionService', () => ({
  registerScanEarns: async () => ({ earns: true, demo: false, status: {} }),
  loyaltyNeverStarted: async () => false
}));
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

describe('register scan atStore', () => {
  beforeEach(() => { mockAward.mockClear(); mockAttempt.mockClear(); });

  test('atStore false: no points, says why, still answers with the store', async () => {
    const out = await run({ code: 'REG001', atStore: false });
    expect(mockAward).not.toHaveBeenCalled();
    expect(out.data).toMatchObject({ kind: 'register', awarded: null, notAtStore: true, loyaltyLive: true });
  });

  test('missing or true: points as before', async () => {
    for (const body of [{ code: 'REG001' }, { code: 'REG001', atStore: true }]) {
      const out = await run(body);
      expect(out.data.awarded).toEqual({ type: 'venue_visit', points: 25 });
      expect(out.data.notAtStore).toBeUndefined();
    }
    expect(mockAward).toHaveBeenCalledTimes(2);
  });

  test("the app's fix far from the store: no points, recorded for the owner", async () => {
    const out = await run({ code: 'REG001', location: { latitude: 35.27, longitude: -80.858, accuracy: 10 } });
    expect(mockAward).not.toHaveBeenCalled();
    expect(mockAttempt).toHaveBeenCalledTimes(1);
    expect(mockAttempt.mock.calls[0][2]).toEqual({ reason: 'far', location: 'far' });
    expect(out.data).toMatchObject({ awarded: null, notAtStore: true });
  });

  test("the app's fix at the store earns, stamped near; location off earns, stamped off", async () => {
    await run({ code: 'REG001', location: { latitude: 35.2162, longitude: -80.858, accuracy: 30 } });
    await run({ code: 'REG001', locationOff: true });
    expect(mockAward.mock.calls.map((c) => c[2])).toEqual([{ location: 'near' }, { location: 'off' }]);
    expect(mockAttempt).not.toHaveBeenCalled();
  });

  test('a scan that earns nothing (already today, removed) is logged for the owner', async () => {
    mockAward.mockResolvedValueOnce({ awarded: false, duplicate: true, reason: 'already_today' });
    mockAward.mockResolvedValueOnce({ awarded: false, reason: 'removed' });
    await run({ code: 'REG001', location: { latitude: 35.2162, longitude: -80.858, accuracy: 30 } });
    await run({ code: 'REG001' });
    expect(mockAttempt.mock.calls.map((c) => c[2])).toEqual([
      { reason: 'already_today', location: 'near' },
      { reason: 'removed', location: 'unknown' }
    ]);
  });

  // Wes, 2026-12-05: "I don't like that they can get the rewards with
  // location services off" — off earns nothing for a client that asks to turn
  // it on; on but no answer still earns; an older app keeps paying
  test('Location off: no points for an app that asks to turn it on; logged for the owner', async () => {
    const out = await run({ code: 'REG001', locationOff: true, locationRequired: true });
    expect(mockAward).not.toHaveBeenCalled();
    expect(out.data).toMatchObject({ awarded: null, locationOff: true });
    expect(out.data.notAtStore).toBeUndefined();
    expect(mockAttempt.mock.calls[0][2]).toEqual({ reason: 'location_off', location: 'off' });
  });

  test('Location on but no answer still earns; an older app with Location off still earns', async () => {
    await run({ code: 'REG001', locationRequired: true });
    await run({ code: 'REG001', locationOff: true });
    expect(mockAward.mock.calls.map((c) => c[2])).toEqual([{ location: 'unknown' }, { location: 'off' }]);
  });
});

