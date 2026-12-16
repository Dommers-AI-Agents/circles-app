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

const PROVIDERS = ['square', 'stripe', 'clover'];
const MODES = ['counter', 'pos'];
// Charged when the store accepts the order by default, at pickup if the store
// turns that on (Wes, 2026-12-05: "default to pay on acceptance with an allow
// to pay on pickup toggle")
const CAPTURE_ON = ['accept', 'pickup'];
const DEFAULT_CAPTURE_ON = 'accept';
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
function totals(lines, { taxRateBps = 0, tip = null, shippingCents = 0 } = {}) {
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
  // The store's flat shipping charge for a shipped order (orders/fulfilmentRules); never taxed here
  const shipping = Number.isInteger(shippingCents) && shippingCents > 0 ? shippingCents : 0;
  const total = subtotal + tax + tipCents + shipping;
  if (total <= 0) throw new ServiceError(400, 'nothing_to_pay', 'There’s nothing to pay for.');
  if (total > LIMITS.maxOrderCents) throw new ServiceError(400, 'order_too_large', 'Orders over $1,000 are paid at the store.');
  return { subtotal, tax, tip: tipCents, ...(shipping ? { shipping } : {}), total, currency: 'usd' };
}

/**
 * What happens to the money when an order moves, given where it stands
 * ('held' or 'charged'): 'capture', 'void', 'refund', or null. A store that
 * cancels an order it already accepted (and so charged) refunds it. Pure.
 */
function moneyStep(action, { captureOn = DEFAULT_CAPTURE_ON, status = 'held' } = {}) {
  if (status === 'charged') return action === 'decline' ? 'refund' : null;
  if (status !== 'held') return null;
  if (['decline', 'cancel', 'expire'].includes(action)) return 'void';
  if (action === 'picked_up') return 'capture';
  // "Ready now" straight from placed skips accept, so it charges too
  if ((action === 'accept' || action === 'ready') && captureOn === 'accept') return 'capture';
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
function paymentFor(venue, { posMode = mode(), now = new Date() } = {}) {
  const p = (venue && venue.ordering && venue.ordering.payment) || null;
  if (!p || p.mode !== 'pos' || !p.provider || posMode === 'off') return null;
  // Paused after a burst of declined cards (possible card testing): back to
  // the counter until the pause runs out, then on again by itself
  if (p.pausedUntil && Date.parse(p.pausedUntil) > now.getTime()) return null;
  return {
    mode: 'pos',
    provider: p.provider,
    // What the card form needs: public ids only (Square app + location, or
    // Stripe's publishable key + the store's account)
    client: p.client || null,
    captureOn: p.captureOn || DEFAULT_CAPTURE_ON,
    tips: p.tips !== false,
    tipPercents: TIP_PERCENTS,
    taxRateBps: p.taxRateBps || 0
  };
}

const money = (c) => `$${(c / 100).toFixed(2)}`;

/**
 * One line about the money for the customer, for pushes, emails and the
 * status page: where it stands for an order paid online, or "Pay at pickup."
 * Pure.
 */
function customerPayLine(payment, { mode = null } = {}) {
  const counter = !mode || mode === 'pickup';
  if (!payment || !payment.amount) return counter ? 'Pay at pickup.' : '';
  const total = money(payment.amount.total);
  switch (payment.status) {
    case 'held': return payment.captureOn === 'pickup' && counter ? `Your card is charged ${total} when you pick it up.` : `Your card is charged ${total} when the store accepts it.`;
    case 'charged': return `Paid ${total}.`;
    case 'released': return 'Nothing was charged.';
    case 'refunded': return `Your ${total} was refunded.`;
    case 'charge_failed': return counter ? 'Your card didn’t go through; pay at the counter.' : 'Your card didn’t go through. The store will be in touch.';
    default: return '';
  }
}

/** The same for the store's team: "Paid $16.90 online" or the estimate at the counter. Pure. */
function teamPayLine(payment, { estimate = null, estimateIsPartial = false } = {}) {
  if (payment && payment.amount) {
    const total = money(payment.amount.total);
    const tip = payment.amount.tip ? ` (incl. ${money(payment.amount.tip)} tip)` : '';
    if (payment.status === 'charged') return `Paid ${total}${tip} online.`;
    if (payment.status === 'held') return `${total}${tip} paid online, charged ${payment.captureOn === 'pickup' ? 'at pickup' : 'when you accept'}.`;
    if (payment.status === 'charge_failed') return `Card didn’t go through: collect ${total} at the counter.`;
    return '';
  }
  return estimate ? `About $${Number(estimate).toFixed(2)}${estimateIsPartial ? ' (plus items priced at the counter)' : ''}, paid at pickup.` : 'Paid at pickup.';
}

// A money step on its way to Square/Stripe. Written in the SAME transaction
// that moves the order, so a second action (a quick decline after accept,
// the sweep, a customer's "picked up") sees it and waits instead of racing
// it (security review 2026-12-08: accept→decline could capture and then fail
// to release, leaving a charged, declined order with no refund).
const MARKERS = { capture: 'capturing', void: 'releasing', refund: 'refunding' };
const IN_FLIGHT = new Set(Object.values(MARKERS));
const DONE = { capture: 'charged', void: 'released', refund: 'refunded' };
const FAILED = { capture: 'charge_failed', void: 'release_failed', refund: 'refund_failed' };

/**
 * Inside the order's transaction: the payment as it should be written with
 * the new status, and the step to run after. Throws while another step is
 * still on its way. Pure.
 */
function beginMoneyStep(payment, action, { now = new Date() } = {}) {
  if (!payment) return { payment: null, step: null };
  if (IN_FLIGHT.has(payment.status)) {
    throw new ServiceError(409, 'payment_busy', 'The payment for this order is still going through. Try again in a moment.');
  }
  const step = moneyStep(action, { captureOn: payment.captureOn, status: payment.status });
  if (!step) return { payment, step: null };
  return { step, payment: { ...payment, status: MARKERS[step], pendingStep: step, pendingAction: action, pendingSince: now.toISOString() } };
}

/** The store's payment setting, cleaned. Pure. */
function normalizePayment(input = {}, existing = {}) {
  const mode = MODES.includes(input.mode) ? input.mode : (existing.mode || 'counter');
  return {
    mode,
    captureOn: CAPTURE_ON.includes(input.captureOn) ? input.captureOn : (existing.captureOn || DEFAULT_CAPTURE_ON),
    tips: input.tips === undefined ? existing.tips !== false : input.tips === true,
    // Only when the POS doesn't price the order itself
    taxRateBps: input.taxRate === undefined ? (existing.taxRateBps || 0) : (taxBps(input.taxRate) ?? existing.taxRateBps ?? 0)
  };
}

module.exports = { MARKERS, IN_FLIGHT, DONE, FAILED, beginMoneyStep, mode, paymentFor, customerPayLine, teamPayLine, PROVIDERS, MODES, CAPTURE_ON, DEFAULT_CAPTURE_ON, TIP_PERCENTS, LIMITS, priceCents, taxBps, totals, moneyStep, normalizePayment };
