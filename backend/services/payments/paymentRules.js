// backend/services/payments/paymentRules.js — paying for an order on the
// STORE's own payment account (Square or Stripe), phase 2 of
// online ordering (Wes, 2026-12-05: "start the process of integrating into
// the top 4 pos systems"). Pure rules; services/payments/* does the I/O.
//
// How a store takes payment for online orders (ordering.payment):
//   'counter' — pay at pickup (the original; the $0 card check is its own
//               switch, ordering.requireCard, and works with this)
//   'pos'     — the card is held on the store's own account when the order
//               is placed, charged when it's picked up (or when the store
//               accepts it, the store's choice), released if it's declined,
//               cancelled or never answered. Whether a released hold is free
//               differs by provider (Stripe: free; Square: not documented,
//               ask before promising it).
const { ServiceError } = require('../../utils/serviceError');

const PROVIDERS = ['square', 'stripe'];
const MODES = ['counter', 'pos'];
const CAPTURE_ON = ['pickup', 'accept'];
const TIP_PERCENTS = [10, 15, 18, 20];
const LIMITS = { maxTipCents: 50000, maxOrderCents: 100000, maxTaxBps: 2000 };

/** "13.49" / "$13.49" → 1349; anything else (MP, "8 / 14") → null. Pure. */
function priceCents(price) {
  const m = String(price == null ? '' : price).trim().match(/^\$?\s*(\d{1,5})(?:[.,](\d{1,2}))?\s*(?:usd)?$/i);
  if (!m) return null;
  return Number(m[1]) * 100 + Number(((m[2] || '') + '00').slice(0, 2));
}

/** Basis points of a tax rate given as a percent ("7.25" → 725). Pure. */
function taxBps(rate) {
  const n = Number(rate);
  if (!Number.isFinite(n) || n < 0 || n * 100 > LIMITS.maxTaxBps) return null;
  return Math.round(n * 100);
}

/**
 * The money for an order the store charges online: every line must have a
 * real price (an "MP" item can't be paid ahead), tax from the store's rate
 * (a POS that prices the order itself replaces it), tip as chosen.
 * `tip` = { percent } or { cents } or nothing. Returns cents.
 */
function totals(lines, { taxRateBps = 0, tip = null } = {}) {
  let subtotal = 0;
  for (const l of lines) {
    const each = priceCents(l.price);
    if (each === null) {
      throw new ServiceError(409, 'price_at_counter', `“${l.name}” is priced at the counter, so this order can’t be paid ahead. Remove it or pay at pickup.`);
    }
    subtotal += each * l.qty;
  }
  const tax = Math.round((subtotal * (taxRateBps || 0)) / 10000);
  let tipCents = 0;
  if (tip && Number.isFinite(Number(tip.percent))) {
    if (!TIP_PERCENTS.includes(Number(tip.percent)) && Number(tip.percent) !== 0) throw new ServiceError(400, 'bad_tip', 'Choose a tip.');
    tipCents = Math.round((subtotal * Number(tip.percent)) / 100);
  } else if (tip && Number.isFinite(Number(tip.cents))) {
    tipCents = Math.max(0, Math.round(Number(tip.cents)));
  }
  if (tipCents > LIMITS.maxTipCents) throw new ServiceError(400, 'bad_tip', 'That tip is more than we can take online.');
  const total = subtotal + tax + tipCents;
  if (total <= 0) throw new ServiceError(400, 'nothing_to_pay', 'There’s nothing to pay for.');
  if (total > LIMITS.maxOrderCents) throw new ServiceError(400, 'order_too_large', 'Orders over $1,000 are paid at the store.');
  return { subtotal, tax, tip: tipCents, total, currency: 'usd' };
}

/**
 * What happens to the held money when an order moves: 'capture', 'void',
 * or null (nothing yet). `captureOn` is the store's choice. Pure.
 */
function moneyStep(action, { captureOn = 'pickup' } = {}) {
  if (['decline', 'cancel', 'expire'].includes(action)) return 'void';
  if (action === 'picked_up') return 'capture';
  if (action === 'accept' && captureOn === 'accept') return 'capture';
  return null;
}

/**
 * The server switch POS_PAYMENTS: 'off', 'test' (default: only super-users
 * connect, so Wes tries it on a store first) or 'on'.
 */
const mode = (env = process.env) => {
  const v = String(env.POS_PAYMENTS || 'test').toLowerCase();
  return ['off', 'test', 'on'].includes(v) ? v : 'test';
};

/**
 * How customers pay this store, as the menu/checkout shows it, or null for
 * pay at the counter. Pure: reads only the venue's own setting.
 */
function paymentFor(venue, { posMode = mode() } = {}) {
  const p = (venue && venue.ordering && venue.ordering.payment) || null;
  if (!p || p.mode !== 'pos' || !p.provider || posMode === 'off') return null;
  return {
    mode: 'pos',
    provider: p.provider,
    // What the card form needs: public ids only (Square app + location, or
    // Stripe's publishable key + the store's account)
    client: p.client || null,
    captureOn: p.captureOn || 'pickup',
    tips: p.tips !== false,
    tipPercents: TIP_PERCENTS,
    taxRateBps: p.taxRateBps || 0
  };
}

/** The store's payment setting, cleaned. Pure. */
function normalizePayment(input = {}, existing = {}) {
  const mode = MODES.includes(input.mode) ? input.mode : (existing.mode || 'counter');
  return {
    mode,
    captureOn: CAPTURE_ON.includes(input.captureOn) ? input.captureOn : (existing.captureOn || 'pickup'),
    tips: input.tips === undefined ? existing.tips !== false : input.tips === true,
    // Only when the POS doesn't price the order itself
    taxRateBps: input.taxRate === undefined ? (existing.taxRateBps || 0) : (taxBps(input.taxRate) ?? existing.taxRateBps ?? 0)
  };
}

module.exports = { mode, paymentFor, PROVIDERS, MODES, CAPTURE_ON, TIP_PERCENTS, LIMITS, priceCents, taxBps, totals, moneyStep, normalizePayment };
