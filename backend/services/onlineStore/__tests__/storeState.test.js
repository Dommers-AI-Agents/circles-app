const { storeState, paidBusiness, isOnlineStore, nextStep, enabled } = require('../storeState');

const now = new Date('2026-12-16T12:00:00Z');
const later = '2027-01-16T12:00:00Z';
const store = (status) => ({ venueId: 'v1', isVirtual: true, onlineStore: { status } });

describe('paidBusiness', () => {
  test('a free period is not paid', () => {
    expect(paidBusiness({ ownerSubscriptionStatus: 'trial', ownerSubscriptionExpiryDate: later }, { now })).toBe(false);
  });
  test('an active Apple subscription is paid', () => {
    expect(paidBusiness({ ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: later }, { now })).toBe(true);
    expect(paidBusiness({ ownerSubscriptionStatus: 'grace_period', ownerSubscriptionExpiryDate: later }, { now })).toBe(true);
  });
  test('an expired one is not', () => {
    expect(paidBusiness({ ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: '2026-12-01T00:00:00Z' }, { now })).toBe(false);
  });
  test('a card subscription counts once an invoice with money is paid', () => {
    const base = { ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: later, ownerSubscriptionSource: 'stripe' };
    expect(paidBusiness(base, { now })).toBe(false);
    expect(paidBusiness({ ...base, ownerFirstPaidAt: '2026-12-16T00:00:00Z' }, { now })).toBe(true);
  });
  test('staff grants count; nobody and nothing do not', () => {
    expect(paidBusiness({ isSuperUser: true })).toBe(true);
    expect(paidBusiness({ ownerManuallyVerified: true })).toBe(true);
    expect(paidBusiness(null)).toBe(false);
    expect(paidBusiness({})).toBe(false);
  });
});

describe('storeState', () => {
  const paid = { ownerSubscriptionStatus: 'active', ownerSubscriptionExpiryDate: later };
  const trial = { ownerSubscriptionStatus: 'trial', ownerSubscriptionExpiryDate: later };

  test('waiting for approval: only the preview link, nothing sold', () => {
    const s = storeState(store('pending'), paid, { now });
    expect(s).toMatchObject({ online: true, status: 'pending', reachable: false, preview: true, indexable: false, canSell: false, canRequestDomain: false });
    expect(nextStep(s)).toBe('waiting_for_approval');
  });
  test('approved, not paid: open by address, marked preview, hidden from search, nothing sold', () => {
    for (const owner of [{}, trial, null]) {
      const s = storeState(store('approved'), owner, { now });
      expect(s).toMatchObject({ reachable: true, preview: true, indexable: false, canSell: false, canRequestDomain: false });
      expect(nextStep(s)).toBe('subscribe');
    }
  });
  test('approved and paid: live', () => {
    const s = storeState(store('approved'), paid, { now });
    expect(s).toMatchObject({ reachable: true, preview: false, indexable: true, canSell: true, canRequestDomain: true });
    expect(nextStep(s)).toBe('live');
  });
  test('declined stays closed even when paid', () => {
    const s = storeState(store('declined'), paid, { now });
    expect(s).toMatchObject({ reachable: false, indexable: false, canSell: false });
    expect(nextStep(s)).toBe('declined');
  });
  test('an unknown status is treated as waiting', () => {
    expect(storeState(store('whatever'), paid, { now }).status).toBe('pending');
  });
  test('a store that is not an online store keeps today\'s rules', () => {
    const s = storeState({ venueId: 'v2' }, trial, { now });
    expect(s).toMatchObject({ online: false, reachable: true, preview: false, indexable: true, canSell: null, canRequestDomain: false });
    expect(storeState({ venueId: 'v2' }, paid, { now }).canRequestDomain).toBe(true);
    expect(nextStep(s)).toBeNull();
  });
});

test('isOnlineStore and the switch', () => {
  expect(isOnlineStore({ onlineStore: { status: 'pending' } })).toBe(true);
  expect(isOnlineStore({ isVirtual: true })).toBe(false);
  expect(isOnlineStore(null)).toBe(false);
  expect(enabled({ ONLINE_STORES: '1' })).toBe(true);
  expect(enabled({})).toBe(false);
});
