// When a referral counts for the person whose code was used (security review
// 2026-12-18: throwaway accounts applying one code earned 30 days each)
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));
const mockAdminDb = { value: mockDb };
jest.mock('firebase-admin', () => ({ firestore: Object.assign(() => mockAdminDb.value, { FieldValue: {} }) }));

const { referralCounts, inviteeActivated, checkReferral, sortUnclaimed } = require('../referralRules');

const proven = { email: 'friend@example.com', emailProvenAt: '2026-12-18T12:00:00.000Z', createdAt: '2026-12-18T11:00:00.000Z', referredBy: 'me' };
const ask = (invitee, extra = {}) => referralCounts({ referrerId: 'me', inviteeId: 'friend', invitee, activated: true, ...extra });

describe('referralCounts', () => {
  test('a real friend: email proved and the app used', () => {
    expect(ask(proven)).toEqual({ counts: true, reason: null });
    // Signed in with Apple or Google: the provider verified the address
    expect(ask({ email: 'f@example.com', createdAt: '2026-12-19T00:00:00.000Z', linkedProviders: { apple: 'a' }, referredBy: 'me' }).counts).toBe(true);
  });
  test('an instant sign-up that never confirmed its email does not count, nor an account with no email', () => {
    expect(ask({ ...proven, emailUnverified: true })).toEqual({ counts: false, reason: 'email_not_proven' });
    expect(ask({ createdAt: '2026-12-19T00:00:00.000Z', referredBy: 'me' }).reason).toBe('email_not_proven');
    expect(ask({ email: '  ', referredBy: 'me' }).reason).toBe('email_not_proven');
    // A friend who signed up with a passkey (the app's usual way in) does count
    expect(ask({ email: 'x@example.com', createdAt: '2026-12-19T00:00:00.000Z', linkedProviders: { passkey: 'u' }, referredBy: 'me' }).counts).toBe(true);
  });
  test('an account that never used the app does not count yet', () => {
    expect(ask(proven, { activated: false })).toEqual({ counts: false, reason: 'invitee_not_activated' });
  });
  test('our own test and demo accounts never count', () => {
    expect(ask({ ...proven, isTestAccount: true }).reason).toBe('test_account');
    expect(ask({ ...proven, isFakeProfile: true }).reason).toBe('test_account');
    expect(ask({ ...proven, email: 'tester1.6.9@favcircles.com' }).reason).toBe('test_account');
    expect(ask({ ...proven, email: 'appreview@favcircles.com' }).reason).toBe('test_account');
  });
  test('a second account of someone already here, a closed one, a missing one, yourself', () => {
    expect(ask({ ...proven, mergedInto: 'me' }).reason).toBe('merged_account');
    expect(ask({ ...proven, active: false }).reason).toBe('account_closed');
    expect(ask({ ...proven, isDeleted: true }).reason).toBe('account_closed');
    expect(ask(null).reason).toBe('invitee_missing');
    expect(referralCounts({ referrerId: 'me', inviteeId: 'me', invitee: proven, activated: true }).reason).toBe('self_referral');
    expect(ask({ ...proven, referredBy: 'someone-else' }).reason).toBe('referrer_mismatch');
    expect(ask({ ...proven, referredBy: undefined }).reason).toBe('referrer_mismatch');
  });
});

describe('with the database', () => {
  beforeEach(() => { for (const c of ['users', 'places', 'connections']) mockDb.rows(c).clear(); });
  const put = (c, id, data) => mockDb.collection(c).doc(id).set(data);

  test('activated = one live saved place or one accepted connection', async () => {
    expect(await inviteeActivated(mockDb, 'friend')).toBe(false);
    await put('places', 'p0', { addedBy: 'friend', deletedAt: '2026-12-18T00:00:00.000Z' });
    await put('connections', 'c0', { userId: 'friend', connectedUserId: 'me', status: 'pending' });
    expect(await inviteeActivated(mockDb, 'friend')).toBe(false);
    await put('places', 'p1', { addedBy: 'friend', deletedAt: null });
    expect(await inviteeActivated(mockDb, 'friend')).toBe(true);
    await put('connections', 'c1', { userId: 'me', connectedUserId: 'other', status: 'accepted' });
    expect(await inviteeActivated(mockDb, 'other')).toBe(true);
    expect(await inviteeActivated(mockDb, null)).toBe(false);
  });

  test('ten throwaway sign-ups earn nothing; the one real friend does; nothing waiting is dropped', async () => {
    const rewards = [];
    for (let i = 0; i < 10; i += 1) {
      await put('users', `throw${i}`, { email: `throw${i}@example.com`, emailUnverified: true, createdAt: '2026-12-18T13:00:00.000Z', referredBy: 'me' });
      rewards.push({ userId: `throw${i}`, date: '2026-12-18T13:00:00.000Z', type: 'referral', value: 30 });
    }
    await put('users', 'friend', proven);
    await put('places', 'p1', { addedBy: 'friend', deletedAt: null });
    rewards.push({ userId: 'friend', date: '2026-12-18T14:00:00.000Z', type: 'referral', value: 30 });
    // A confirmed friend who hasn't used the app yet
    await put('users', 'idle', { ...proven, email: 'idle@example.com' });
    rewards.push({ userId: 'idle', date: '2026-12-18T15:00:00.000Z', type: 'referral', value: 30 });

    const { ready, waiting } = await sortUnclaimed(mockDb, 'me', rewards);
    expect(ready.map((r) => r.userId)).toEqual(['friend']);
    expect(waiting).toHaveLength(11);
    expect((await checkReferral(mockDb, { referrerId: 'me', inviteeId: 'idle' })).reason).toBe('invitee_not_activated');

    // Later the idle friend saves a place: their reward is ready, still there
    await put('places', 'p2', { addedBy: 'idle', deletedAt: null });
    expect((await sortUnclaimed(mockDb, 'me', rewards)).ready.map((r) => r.userId)).toEqual(['friend', 'idle']);
  });

  test('one reward per person: a second row for someone already paid for never counts', async () => {
    await put('users', 'friend', proven);
    await put('places', 'p1', { addedBy: 'friend', deletedAt: null });
    const rewards = [
      { userId: 'friend', claimed: true, value: 30 },
      { userId: 'friend', value: 30 },
      { value: 30 }
    ];
    expect((await sortUnclaimed(mockDb, 'me', rewards)).ready).toEqual([]);
    const twice = [{ userId: 'friend', value: 30 }, { userId: 'friend', value: 30 }];
    expect((await sortUnclaimed(mockDb, 'me', twice)).ready).toHaveLength(1);
  });

  test('claiming pays for the friends who count and leaves the rest waiting', async () => {
    const controller = require('../../controllers/referralController');
    await put('users', 'friend', proven);
    await put('places', 'p1', { addedBy: 'friend', deletedAt: null });
    await put('users', 'throw', { email: 'throw@example.com', emailUnverified: true, referredBy: 'me' });
    await put('users', 'me', { email: 'me@example.com', referralCode: 'ABC123', referralCount: 2, referralRewards: [
      { userId: 'throw', date: '2026-12-18T13:00:00.000Z', type: 'referral', value: 30 },
      { userId: 'friend', date: '2026-12-18T14:00:00.000Z', type: 'referral', value: 30 }
    ] });
    const call = async (handler) => {
      const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
      await handler({ user: { uid: 'me' }, body: {} }, res);
      return res;
    };
    expect((await call(controller.getReferralStatus)).body).toMatchObject({ success: true, referralCount: 2, totalRewards: 2, unclaimedRewards: 1 });

    const claimed = await call(controller.claimReferralRewards);
    expect(claimed.body).toMatchObject({ success: true, daysAdded: 30 });
    const me = (await mockDb.collection('users').doc('me').get()).data();
    expect(me.referralRewards.map((r) => [r.userId, r.claimed === true])).toEqual([['throw', false], ['friend', true]]);
    expect(me.subscriptionStatus).toBe('active');

    // Only the throwaway is left: nothing to claim, said kindly, in the same answer shape
    const again = await call(controller.claimReferralRewards);
    expect(again.statusCode).toBe(400);
    expect(again.body).toEqual({ success: false, error: 'Your referral rewards unlock once your friends confirm their email and save their first place' });
    expect((await call(controller.getReferralStatus)).body.unclaimedRewards).toBe(0);
    expect((await mockDb.collection('users').doc('me').get()).data().referralRewards).toHaveLength(2);
  });
});
