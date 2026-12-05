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

  test('charged when the store accepts by default, at pickup if the store chooses; released otherwise; refunded if cancelled after charging', () => {
    expect(rules.moneyStep('accept')).toBe('capture');
    expect(rules.moneyStep('ready')).toBe('capture');
    expect(rules.moneyStep('accept', { captureOn: 'pickup' })).toBeNull();
    expect(rules.moneyStep('ready', { captureOn: 'pickup' })).toBeNull();
    expect(rules.moneyStep('picked_up', { captureOn: 'pickup' })).toBe('capture');
    for (const a of ['decline', 'cancel', 'expire']) expect(rules.moneyStep(a)).toBe('void');
    expect(rules.moneyStep('decline', { status: 'charged' })).toBe('refund');
    expect(rules.moneyStep('picked_up', { status: 'charged' })).toBeNull();
    expect(rules.moneyStep('decline', { status: 'released' })).toBeNull();
  });

  test('the store’s payment setting keeps what it had when a field is left out', () => {
    const first = rules.normalizePayment({ mode: 'pos', taxRate: '7.25' });
    expect(first).toEqual({ mode: 'pos', captureOn: 'accept', tips: true, taxRateBps: 725 });
    expect(rules.normalizePayment({ captureOn: 'pickup' }, first)).toEqual({ mode: 'pos', captureOn: 'pickup', tips: true, taxRateBps: 725 });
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

describe('Square’s copy of the order follows along', () => {
  const sq = require('../payments/providers/square');
  test('accepted → reserved, ready → prepared, picked up → completed, declined/cancelled/expired → cancelled', () => {
    expect(sq.squareStateFor('accept', 'charged')).toEqual({ fulfillmentState: 'RESERVED' });
    expect(sq.squareStateFor('ready', 'held')).toEqual({ fulfillmentState: 'PREPARED' });
    expect(sq.squareStateFor('picked_up', 'charged')).toEqual({ orderState: 'COMPLETED', fulfillmentState: 'COMPLETED' });
    expect(sq.squareStateFor('picked_up', 'charge_failed')).toEqual({ fulfillmentState: 'COMPLETED' });
    for (const a of ['decline', 'cancel', 'expire']) expect(sq.squareStateFor(a, 'released')).toEqual({ orderState: 'CANCELED', fulfillmentState: 'CANCELED' });
    // Square won't cancel a paid order: a refunded one gets its pickup cancelled
    expect(sq.squareStateFor('decline', 'refunded')).toEqual({ fulfillmentState: 'CANCELED' });
  });
});

describe('what people are told about the money', () => {
  const held = (captureOn) => ({ status: 'held', captureOn, amount: { total: 1690, tip: 243 } });
  test('the customer', () => {
    expect(rules.customerPayLine(null)).toBe('Pay at pickup.');
    expect(rules.customerPayLine(held('accept'))).toBe('Your card is charged $16.90 when the store accepts it.');
    expect(rules.customerPayLine(held('pickup'))).toBe('Your card is charged $16.90 when you pick it up.');
    expect(rules.customerPayLine({ ...held(), status: 'charged' })).toBe('Paid $16.90.');
    expect(rules.customerPayLine({ ...held(), status: 'refunded' })).toBe('Your $16.90 was refunded.');
    expect(rules.customerPayLine({ ...held(), status: 'released' })).toBe('Nothing was charged.');
  });
  test('the store', () => {
    expect(rules.teamPayLine({ ...held(), status: 'charged' })).toBe('Paid $16.90 (incl. $2.43 tip) online.');
    expect(rules.teamPayLine(held('pickup'))).toBe('$16.90 (incl. $2.43 tip) paid online, charged at pickup.');
    expect(rules.teamPayLine({ ...held(), status: 'charge_failed' })).toBe('Card didn’t go through: collect $16.90 at the counter.');
    expect(rules.teamPayLine(null, { estimate: 13.49 })).toBe('About $13.49, paid at pickup.');
  });
});
