// Paying for an order on the store's own payment system (phase 2, 2026-12-05).
const rules = require('../payments/paymentRules');
const box = require('../../utils/secretBox');

const LINES = [{ name: 'Chicken Torta', price: '13.49', qty: 2 }, { name: 'Soup', price: '$4.99', qty: 1 }];

describe('money', () => {
  test('prices become cents; a price that isn’t a number can’t be paid ahead', () => {
    expect(rules.priceCents('13.49')).toBe(1349);
    expect(rules.priceCents('$4.9')).toBe(490);
    expect(rules.priceCents('12')).toBe(1200);
    expect(rules.priceCents('MP')).toBeNull();
    expect(() => rules.totals([{ name: 'Lobster', price: 'MP', qty: 1 }])).toThrow(expect.objectContaining({ code: 'price_at_counter' }));
  });

  test('subtotal, the store’s tax rate and a tip, in cents (Rhino: $13.49 at 7.25% is $14.47)', () => {
    expect(rules.totals([{ name: 'Chicken Torta', price: '13.49', qty: 1 }], { taxRateBps: rules.taxBps('7.25') }))
      .toEqual({ subtotal: 1349, tax: 98, tip: 0, total: 1447, currency: 'usd' });
    const t = rules.totals(LINES, { taxRateBps: 725, tip: { percent: 18 } });
    expect(t).toEqual({ subtotal: 3197, tax: 232, tip: 575, total: 4004, currency: 'usd' });
    expect(rules.totals(LINES, { tip: { cents: 300 } }).tip).toBe(300);
    expect(() => rules.totals(LINES, { tip: { percent: 33 } })).toThrow(expect.objectContaining({ code: 'bad_tip' }));
    expect(() => rules.totals([{ name: 'Party tray', price: '1200', qty: 1 }])).toThrow(expect.objectContaining({ code: 'order_too_large' }));
  });

  test('the held money is charged at pickup (or on accept, the store’s choice) and released otherwise', () => {
    expect(rules.moneyStep('accept')).toBeNull();
    expect(rules.moneyStep('accept', { captureOn: 'accept' })).toBe('capture');
    expect(rules.moneyStep('ready')).toBeNull();
    expect(rules.moneyStep('picked_up')).toBe('capture');
    for (const a of ['decline', 'cancel', 'expire']) expect(rules.moneyStep(a)).toBe('void');
  });

  test('the store’s payment setting keeps what it had when a field is left out', () => {
    const first = rules.normalizePayment({ mode: 'pos', taxRate: '7.25' });
    expect(first).toEqual({ mode: 'pos', captureOn: 'pickup', tips: true, taxRateBps: 725 });
    expect(rules.normalizePayment({ captureOn: 'accept' }, first)).toEqual({ mode: 'pos', captureOn: 'accept', tips: true, taxRateBps: 725 });
    expect(rules.normalizePayment({ mode: 'bogus', taxRate: '99' }, first)).toEqual(first);
  });
});

describe('sealed tokens', () => {
  const env = { POS_TOKEN_KEY: Buffer.alloc(32, 7).toString('base64') };
  test('a token goes in sealed and comes out the same; never readable in the stored value', () => {
    const sealed = box.seal('sq0atp-secret-token', { env });
    expect(sealed).not.toContain('secret');
    expect(box.open(sealed, { env })).toBe('sq0atp-secret-token');
    expect(box.seal(null, { env })).toBeNull();
  });
  test('a changed value or another key fails instead of returning garbage', () => {
    const sealed = box.seal('token', { env });
    const parts = sealed.split(':'); parts[3] = Buffer.from('tampered').toString('base64');
    expect(() => box.open(parts.join(':'), { env })).toThrow();
    expect(() => box.open(sealed, { env: { POS_TOKEN_KEY: Buffer.alloc(32, 9).toString('base64') } })).toThrow();
    expect(box.isConfigured({})).toBe(false);
  });
});
