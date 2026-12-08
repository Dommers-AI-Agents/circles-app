// Wes hears about every store that sets up, changes or drops paying online (2026-12-08).
const { message } = require('../payments/paymentAlerts');

test('the alert names the store, who, which system and the settings', () => {
  const m = message('turned_on', {
    venue: { venueId: 'v1', name: 'Rhino Market' }, user: { displayName: 'Ana Diaz', email: 'ana@rhino.example' },
    provider: 'stripe', merchantName: 'Rhino Market & Deli', settings: { mode: 'pos', captureOn: 'accept', tips: true, taxRateBps: 725 }
  });
  expect(m.title).toBe('Rhino Market now takes payment online (Stripe)');
  expect(m.body).toContain('Store: Rhino Market (v1)');
  expect(m.body).toContain('By: Ana Diaz · ana@rhino.example');
  expect(m.body).toContain('System: Stripe — Rhino Market & Deli');
  expect(m.body).toContain('Charged: when the store accepts');
  expect(m.body).toContain('Sales tax: 7.25%');
  expect(message('connected', { venue: { name: 'Rhino Market' }, provider: 'square' }).title).toBe('Rhino Market connected Square');
  expect(message('disconnected', { venue: { name: 'Rhino Market' }, provider: 'square' }).title).toBe('Rhino Market disconnected Square');
  expect(message('needs_reconnect', { venue: { name: 'Rhino Market' }, provider: 'square', reason: 'revoked' }).body).toContain('Why: revoked');
});
