// Loyalty comes with the store's own widget (Wes, 2026-11-30): for the
// widget's free 90 days the store's rewards are live, then Business keeps
// them running.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));

const { venueLoyaltyStatus, registerScanEarns, isVenueBusinessLive } = require('../ownerSubscriptionService');
const { freeUntil, isWidgetLoyaltyWindow, FREE_MS } = require('../storeWidgetWindow');

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
const widget = (createdAt, extra = {}) => ({ enabled: true, slug: 'k', createdAt, ...extra });

beforeEach(async () => {
  mockDb.rows('users').clear();
  await mockDb.collection('users').doc('free').set({ displayName: 'Claimed, free plan' });
});

test('a widget inside its 90 days makes loyalty live, reason store_widget', async () => {
  const venue = { venueId: 'v1', ownerUserId: 'free', storeWidget: widget(daysAgo(10)) };
  expect(await venueLoyaltyStatus(venue)).toEqual({ active: true, reason: 'store_widget' });
  expect(await registerScanEarns(venue)).toMatchObject({ earns: true });
  // Loyalty, not ordering: order ahead still needs Business
  expect(await isVenueBusinessLive(venue)).toBe(false);
});

test('after 90 days, switched off, or never created: no loyalty from the widget', async () => {
  expect((await venueLoyaltyStatus({ venueId: 'v2', ownerUserId: 'free', storeWidget: widget(daysAgo(91)) })).active).toBe(false);
  expect((await venueLoyaltyStatus({ venueId: 'v3', ownerUserId: 'free', storeWidget: widget(daysAgo(1), { enabled: false }) })).active).toBe(false);
  expect((await venueLoyaltyStatus({ venueId: 'v4', ownerUserId: 'free' })).active).toBe(false);
  expect((await venueLoyaltyStatus({ venueId: 'v5', ownerUserId: 'free', active: false, storeWidget: widget(daysAgo(1)) })).active).toBe(false);
});

test('an unclaimed store gets nothing from a widget (no owner)', async () => {
  expect(await venueLoyaltyStatus({ venueId: 'v6', storeWidget: widget(daysAgo(1)) })).toEqual({ active: false, reason: 'no_owner' });
});

test('a comp still reads as a comp', async () => {
  const status = await venueLoyaltyStatus({ venueId: 'v7', ownerUserId: 'free', loyaltyComped: true, storeWidget: widget(daysAgo(1)) });
  expect(status.reason).toBe('comp');
});

test('the window is exactly 90 days from creation', () => {
  const created = '2026-11-30T00:00:00.000Z';
  expect(freeUntil({ storeWidget: widget(created) })).toBe(new Date(Date.parse(created) + FREE_MS).toISOString());
  expect(isWidgetLoyaltyWindow({ storeWidget: widget(created) }, Date.parse(created) + FREE_MS - 1)).toBe(true);
  expect(isWidgetLoyaltyWindow({ storeWidget: widget(created) }, Date.parse(created) + FREE_MS)).toBe(false);
  expect(freeUntil({})).toBeNull();
});
