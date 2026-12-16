// A store setup code's own App Clip card (Wes, 2026-12-16: the owner saw
// "Saw it on their phone? Save it.").
jest.mock('../../config/firebase', () => ({ getFirestore: () => ({}), getMessaging: () => ({}), FieldValue: {}, admin: { firestore: { FieldValue: {} } } }));
const cards = require('../appClipExperienceService');
const { ownerCardVenue, waitsForOwner } = require('../storeSetupClipCard');

const code = (over = {}) => ({ code: 'YQX85YCX', kind: 'storeSetup', ownerName: 'Paul Smith',
  store: { name: 'Finders Coffee', globalPlaceId: 'gp1' }, redeemedBy: null, expiresAt: null, ...over });

test('greets the owner by first name and names the store', () => {
  const copy = cards.copyFor(ownerCardVenue(code()), 'window');
  expect(copy.title).toBe('Paul, your store is here');
  expect(copy.subtitle).toBe('See who saves Finders Coffee and bring them back.');
  expect(copy.name).toBe('Finders Coffee');
  expect(copy.hook).toEqual(['Your store.', 'Your regulars.']);
});

test('no name, or words too long for Apple, fall back without them', () => {
  const copy = cards.copyFor(ownerCardVenue(code({ ownerName: null, store: { name: 'The Extraordinarily Long Name Coffee Roasting Company Downtown' } })), 'window');
  expect(copy.title).toBe('Your store is on FavCircles');
  expect(copy.subtitle).toBe('See who saves your store and bring them back.');
  expect(copy.title.length).toBeLessThanOrEqual(cards.TITLE_MAX);
});

test('the card is only for a code still waiting for its owner', () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  expect(waitsForOwner(code(), now)).toBe(true);
  expect(waitsForOwner(code({ redeemedBy: 'u1' }), now)).toBe(false);
  expect(waitsForOwner(code({ expiresAt: '2026-12-15T00:00:00Z' }), now)).toBe(false);
  expect(waitsForOwner(code({ expiresAt: '2026-12-20T00:00:00Z' }), now)).toBe(true);
  expect(waitsForOwner(code({ kind: 'place' }), now)).toBe(false);
});

test('the shared /q card no longer assumes a friend\'s phone', () => {
  const copy = cards.copyFor({ genericJoin: true, scanActions: true, venueName: 'FavCircles' }, 'window');
  expect(copy.hook.join(' ')).not.toMatch(/phone/i);
  expect(copy.title).toBe('FavCircles');
});
