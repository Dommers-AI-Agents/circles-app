// One App Store subscription, one FavCircles account (2026-11-07)
jest.mock('firebase-admin/firestore', () => ({ FieldValue: { delete: () => '__delete__' } }));
const own = require('../subscriptionOwnership');

const makeDb = (users) => ({
  collection: () => ({
    where: (field, op, value) => ({
      limit: () => ({
        get: async () => ({
          docs: Object.entries(users).filter(([, u]) => u[field] === value).map(([id, u]) => ({ id, data: () => u }))
        })
      })
    }),
    doc: (id) => ({ update: async (u) => { users[id] = { ...users[id], ...u }; } })
  })
});

test('masks the other account\'s email', () => {
  expect(own.maskEmail('sgroiwes@gmail.com')).toBe('s•••@gmail.com');
  expect(own.maskEmail(null)).toBeNull();
});

test('a subscription nobody holds applies', async () => {
  const db = makeDb({});
  expect(await own.decide(db, { originalTransactionId: 't1', userId: 'new' })).toEqual({ action: 'apply' });
});

test('another account holding it blocks, unless they ask to move it', async () => {
  const users = { main: { appleOriginalTransactionId: 't1', email: 'sgroiwes@gmail.com', subscriptionStatus: 'active' } };
  const db = makeDb(users);
  expect(await own.decide(db, { originalTransactionId: 't1', userId: 'tester' }))
    .toEqual({ action: 'blocked', emailHint: 's•••@gmail.com' });
  expect(users.main.subscriptionStatus).toBe('active');

  expect(await own.decide(db, { originalTransactionId: 't1', userId: 'tester', transfer: true }))
    .toEqual({ action: 'moved', from: 'main' });
  expect(users.main.subscriptionStatus).toBe('expired');
  expect(users.main.appleOriginalTransactionId).toBe('__delete__');
  expect(users.main.subscriptionMovedTo).toBe('tester');
});

test('the account that already holds it keeps applying; merged-away accounts don\'t count', async () => {
  const db = makeDb({ old: { appleOriginalTransactionId: 't1', mergedInto: 'main' } });
  expect(await own.decide(db, { originalTransactionId: 't1', userId: 'main', alreadyHeldHere: true })).toEqual({ action: 'apply' });
  expect(await own.decide(db, { originalTransactionId: 't1', userId: 'main' })).toEqual({ action: 'apply' });
});

// Wes, 2026-11-30: testing the App Clip signed in as tester158.1@favcircles.com
// moved his own Premium onto that test account.
test('a test account never takes a real account\'s subscription, and isn\'t offered it', async () => {
  const users = { main: { appleOriginalTransactionId: 't1', email: 'sgroiwes@gmail.com', subscriptionStatus: 'active' } };
  const db = makeDb(users);
  expect(await own.decide(db, { originalTransactionId: 't1', userId: 'tester', isTestAccount: true }))
    .toEqual({ action: 'blocked', movable: false });
  expect(await own.decide(db, { originalTransactionId: 't1', userId: 'tester', isTestAccount: true, transfer: true }))
    .toEqual({ action: 'blocked', movable: false });
  expect(users.main.subscriptionStatus).toBe('active');
  expect(users.main.subscriptionMovedTo).toBeUndefined();
});

test('the real account can take it back from a test account', async () => {
  const users = { tester: { appleOriginalTransactionId: 't1', email: 'tester158.1@favcircles.com', isTestAccount: true, subscriptionStatus: 'active' } };
  const db = makeDb(users);
  expect(await own.decide(db, { originalTransactionId: 't1', userId: 'main', transfer: true }))
    .toEqual({ action: 'moved', from: 'tester' });
  expect(users.tester.subscriptionStatus).toBe('expired');
});

// Security review 2026-12-18: the rule ran for Premium only, so one Business
// purchase switched Business on for every account that signed in on the phone
describe('FavCircles Business: one App Store subscription, one account', () => {
  const NOW = new Date('2026-12-18T12:00:00.000Z');
  const soon = '2027-01-18T12:00:00.000Z';
  const past = '2026-11-01T12:00:00.000Z';
  const ask = (db, extra = {}) => own.decide(db, { family: 'business', originalTransactionId: 'b1', userId: 'second', moveLapsed: true, now: NOW, ...extra });

  test('nobody holds it, or this account already does (a restore, a routine re-verify): applies', async () => {
    expect(await ask(makeDb({}))).toEqual({ action: 'apply' });
    const users = { second: { ownerOriginalTransactionId: 'b1', ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: soon } };
    expect(await ask(makeDb(users), { alreadyHeldHere: true })).toEqual({ action: 'apply' });
    expect(await ask(makeDb(users))).toEqual({ action: 'apply' });
    // The Premium transaction of the same number is another field: no clash
    expect(await ask(makeDb({ main: { appleOriginalTransactionId: 'b1', subscriptionStatus: 'active' } }))).toEqual({ action: 'apply' });
  });

  test('another account running on it keeps it: the second account is not switched on', async () => {
    const users = { owner: { ownerOriginalTransactionId: 'b1', email: 'owner@shop.com', ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: soon, ownerSubscriptionVenueId: 'v1' } };
    const db = makeDb(users);
    expect(await ask(db)).toEqual({ action: 'blocked', emailHint: 'o•••@shop.com' });
    for (const status of ['trial', 'grace_period']) {
      users.owner.ownerSubscriptionStatus = status;
      expect((await ask(db)).action).toBe('blocked');
    }
    expect(users.owner).toMatchObject({ ownerOriginalTransactionId: 'b1', ownerSubscriptionStatus: 'grace_period', ownerSubscriptionVenueId: 'v1' });
  });

  test('asked to move it: it leaves the old account, owner fields only', async () => {
    const users = { owner: { ownerOriginalTransactionId: 'b1', email: 'owner@shop.com', ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: soon,
      appleOriginalTransactionId: 'p1', subscriptionStatus: 'active' } };
    expect(await ask(makeDb(users), { transfer: true })).toEqual({ action: 'moved', from: 'owner' });
    expect(users.owner).toMatchObject({ ownerSubscriptionStatus: 'expired', ownerSubscriptionExpiryDate: NOW.toISOString(), ownerOriginalTransactionId: '__delete__', ownerSubscriptionMovedTo: 'second' });
    // Their Premium is untouched
    expect(users.owner).toMatchObject({ appleOriginalTransactionId: 'p1', subscriptionStatus: 'active' });
    expect(users.owner.subscriptionMovedTo).toBeUndefined();
  });

  test('a holder whose Business lapsed gives it up unasked: subscribing again on a new account works', async () => {
    for (const held of [
      { ownerSubscriptionStatus: 'expired', ownerSubscriptionExpiryDate: past },
      { ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: past },
      {}
    ]) {
      const users = { owner: { ownerOriginalTransactionId: 'b1', ...held } };
      expect(await ask(makeDb(users))).toEqual({ action: 'moved', from: 'owner', lapsed: true });
      expect(users.owner.ownerOriginalTransactionId).toBe('__delete__');
    }
    // Premium keeps its own rule: never moved without the ask
    const users = { main: { appleOriginalTransactionId: 't1', email: 'a@x.com', subscriptionStatus: 'expired' } };
    expect((await own.decide(makeDb(users), { originalTransactionId: 't1', userId: 'second' })).action).toBe('blocked');
  });

  test('a holder now paying by card is not switched off, and does not hold up the App Store one', async () => {
    const users = { owner: { ownerOriginalTransactionId: 'b1', ownerSubscriptionSource: 'stripe', ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: soon } };
    expect(await ask(makeDb(users))).toEqual({ action: 'moved', from: 'owner', lapsed: true });
    expect(users.owner).toMatchObject({ ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: soon, ownerSubscriptionSource: 'stripe', ownerOriginalTransactionId: '__delete__' });
  });

  test('merged-away and deleted holders do not count; a test account never takes a real one', async () => {
    expect(await ask(makeDb({ old: { ownerOriginalTransactionId: 'b1', mergedInto: 'second', ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: soon } }))).toEqual({ action: 'apply' });
    expect(await ask(makeDb({ gone: { ownerOriginalTransactionId: 'b1', isDeleted: true, ownerSubscriptionStatus: 'active' } }))).toEqual({ action: 'apply' });
    const users = { owner: { ownerOriginalTransactionId: 'b1', email: 'owner@shop.com', ownerSubscriptionStatus: 'expired', ownerSubscriptionExpiryDate: past } };
    expect(await ask(makeDb(users), { isTestAccount: true, transfer: true })).toEqual({ action: 'blocked', movable: false });
    expect(users.owner.ownerOriginalTransactionId).toBe('b1');
  });

  test('running or not, by status and date', () => {
    expect(own.holderIsLive({ ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: soon }, 'business', NOW)).toBe(true);
    expect(own.holderIsLive({ ownerSubscriptionStatus: 'active' }, 'business', NOW)).toBe(true);
    expect(own.holderIsLive({ ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: past }, 'business', NOW)).toBe(false);
    expect(own.holderIsLive({ ownerSubscriptionStatus: 'expired', ownerSubscriptionExpiryDate: soon }, 'business', NOW)).toBe(false);
    expect(own.holderIsLive({ subscriptionStatus: 'trial', subscriptionExpiryDate: soon }, 'consumer', NOW)).toBe(true);
    expect(own.holderIsLive(null, 'business', NOW)).toBe(false);
  });
});
