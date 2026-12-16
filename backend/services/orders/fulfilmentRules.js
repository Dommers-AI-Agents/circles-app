// backend/services/orders/fulfilmentRules.js — how an order reaches the
// customer (Wes, 2026-12-16: online stores sell physical products with a flat
// shipping charge the owner sets, and services; pickup stays as it was).
//
//   pickup   the customer collects it at the counter (every store until now)
//   ship     it is sent to an address; the store marks it shipped
//   service  nothing to collect or send: the store confirms and does the work
//
// A store has ONE way (its `ordering.fulfilment.mode`). A store with no
// street address can never be pickup. Ship and service orders are always
// paid by card when ordered (there is no counter), never tipped, and the
// store gets days, not minutes, to answer. Pure.
const { ServiceError } = require('../../utils/serviceError');

const MODE = { PICKUP: 'pickup', SHIP: 'ship', SERVICE: 'service' };
const MODES = Object.values(MODE);
const LIMITS = {
  maxShippingCents: 50000,
  note: 200,
  // A shipped or service order waits this long for the store (inside the 7
  // days a card can be held)
  answerHours: 72,
  tracking: 200
};
const STATES = ['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY', 'PR'];

const hasCounter = (venue) => !!venue && venue.isVirtual !== true;
const text = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);

/** The store's way of getting orders to people: { mode, shippingCents, note }. */
function fulfilmentFor(venue) {
  const f = (venue && venue.ordering && venue.ordering.fulfilment) || {};
  let mode = MODES.includes(f.mode) ? f.mode : (hasCounter(venue) ? MODE.PICKUP : MODE.SHIP);
  if (mode === MODE.PICKUP && !hasCounter(venue)) mode = MODE.SHIP;
  const shippingCents = mode === MODE.SHIP && Number.isInteger(f.shippingCents) && f.shippingCents >= 0 ? Math.min(f.shippingCents, LIMITS.maxShippingCents) : 0;
  return { mode, shippingCents, note: f.note || null };
}

/**
 * The owner's setting, checked: { mode, shipping (dollars), note } →
 * { mode, shippingCents, note }. Throws ServiceError 400.
 */
function normalizeFulfilment(input = {}, venue = null) {
  const mode = String(input.mode || '').toLowerCase();
  if (!MODES.includes(mode)) throw new ServiceError(400, 'bad_fulfilment', 'Choose how orders reach customers: pickup, ship or service.');
  if (mode === MODE.PICKUP && !hasCounter(venue)) throw new ServiceError(400, 'no_counter', 'An online store has no counter to pick up at. Choose ship (products) or service.');
  let shippingCents = 0;
  if (mode === MODE.SHIP) {
    const dollars = Number(input.shipping === undefined || input.shipping === null || input.shipping === '' ? 0 : input.shipping);
    if (!Number.isFinite(dollars) || dollars < 0) throw new ServiceError(400, 'bad_shipping', 'Give the shipping charge per order in dollars, like 6.50 (0 for free shipping).');
    shippingCents = Math.round(dollars * 100);
    if (shippingCents > LIMITS.maxShippingCents) throw new ServiceError(400, 'bad_shipping', 'A shipping charge over $500 can’t be taken online.');
  }
  return { mode, shippingCents, note: text(input.note, LIMITS.note) || null };
}

/** Where a shipped order goes, checked (US addresses). Throws ServiceError 400. */
function shipToFor(input) {
  const a = input && typeof input === 'object' ? input : {};
  const out = {
    name: text(a.name, 80), line1: text(a.line1, 120), line2: text(a.line2, 120) || null,
    city: text(a.city, 80), state: text(a.state, 2).toUpperCase(), zip: text(a.zip, 10), country: 'US'
  };
  if (out.name.length < 2) throw new ServiceError(400, 'bad_address', 'Who is it going to? Add the name for the package.');
  if (out.line1.length < 4) throw new ServiceError(400, 'bad_address', 'Add the street address.');
  if (out.city.length < 2) throw new ServiceError(400, 'bad_address', 'Add the city.');
  if (!STATES.includes(out.state)) throw new ServiceError(400, 'bad_address', 'Add the state as two letters, like NC. Orders ship within the United States.');
  if (!/^\d{5}(-\d{4})?$/.test(out.zip)) throw new ServiceError(400, 'bad_address', 'Add the 5-digit zip code.');
  return out;
}

const addressLine = (a) => (a ? [a.name, a.line1, a.line2, `${a.city}, ${a.state} ${a.zip}`].filter(Boolean).join(', ') : '');

/** How long a placed order waits for the store before it expires, in minutes. */
const answerMinutes = (mode, pickupMinutes) => (mode === MODE.PICKUP || !mode ? pickupMinutes : LIMITS.answerHours * 60);

/** What a status is called for this kind of order; null = the pickup wording. */
function label(status, mode) {
  if (mode === MODE.SHIP) return { placed: 'Waiting for the store', accepted: 'Being packed', ready: 'Being packed', picked_up: 'Shipped', declined: 'Declined', cancelled: 'Cancelled', expired: 'Not answered' }[status] || null;
  if (mode === MODE.SERVICE) return { placed: 'Waiting for the store', accepted: 'Confirmed', ready: 'Confirmed', picked_up: 'Completed', declined: 'Declined', cancelled: 'Cancelled', expired: 'Not answered' }[status] || null;
  return null;
}

/**
 * Whether this action fits this kind of order: a shipped or service order is
 * never "ready at the counter", and only the store says it's shipped or done.
 * Returns null when fine, else the message.
 */
function refuses(mode, action, by) {
  if (mode !== MODE.SHIP && mode !== MODE.SERVICE) return null;
  if (action === 'ready') return mode === MODE.SHIP ? 'This order ships. Mark it shipped when it’s on its way.' : 'Mark this order completed when the work is done.';
  if (action === 'picked_up' && by !== 'store') return 'The store marks this order when it’s done.';
  return null;
}

module.exports = { MODE, MODES, LIMITS, STATES, fulfilmentFor, normalizeFulfilment, shipToFor, addressLine, answerMinutes, label, refuses };
