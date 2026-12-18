// backend/services/orders/orderService.js — order ahead from a store's full
// menu, pay at pickup (Wes, 2026-10-20). Business stores that switched
// ordering on; pickup only. No money moves through FavCircles: the order
// carries an estimate and the store charges at the counter.
//
// One `orders/{orderId}` doc per order, read by the customer and the
// store's team. Every step pushes the other side; a new order also emails
// the team. Orders nobody answers expire after 30 minutes (sweep).
const { getFirestore } = require('../../config/firebase');
const { ServiceError } = require('../../utils/serviceError');
const { STICKER_COLLECTIONS } = require('../../models/StickerModels');
const { isSameUser } = require('../idService');
const { isVenueTeamMember, venueManagerIds } = require('../venueHelpers');
const { isVenueBusinessLive } = require('../ownerSubscriptionService');
const dailyBudget = require('../dailyBudget');
const { sendInBackground } = require('../notifyQuiet');
const { escapeHtml } = require('../../utils/text');
const rules = require('./orderRules');
const fulfilmentRules = require('./fulfilmentRules');
const cardRules = require('./cardCheckRules');
const orderPayments = require('../payments/orderPayments');
const { fetchUsersById, nameOf } = require('../userLookup');

const ORDERS = 'orders';
const { STATUS, OPEN, LIMITS } = rules;

const nowIso = () => new Date().toISOString();
const team = (venue) => [venue.ownerUserId, ...venueManagerIds(venue)].filter(Boolean);

async function loadVenue(db, venueId) {
  const doc = await db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(String(venueId || '')).get();
  if (!doc.exists) throw new ServiceError(404, 'store_not_found', 'That store isn’t taking orders.');
  return { venueId: doc.id, ...doc.data() };
}

/**
 * What the customer and the store both see. `customerId` is always a
 * string on the wire: web guests (services/orders/webOrderService) are
 * stored with null and sent as 'guest', because the app decodes the
 * store's order list strictly. `forTeam` adds the guest's phone/email, the
 * store's to call; never shown to anyone else. `users` (fetchUsersById over
 * customerIds) names an app customer as they are now; a web guest keeps the
 * name they typed, and a deleted account its stored one.
 */
const view = (id, o, { forTeam = false, users = null } = {}) => ({
  orderId: id,
  test: o.test === true,
  venueId: o.venueId,
  venueName: o.venueName,
  globalPlaceId: o.globalPlaceId || null,
  customerId: o.customerId || 'guest',
  customerName: (o.customerId && users && nameOf(users.get(String(o.customerId)))) || o.customerName,
  channel: o.channel || 'app',
  ...(forTeam && o.customer ? { customer: { name: o.customer.name || o.customerName, phone: o.customer.phone || null, email: o.customer.email || null } } : {}),
  lines: o.lines,
  note: o.note || null,
  pickup: o.pickup,
  // The card checked for $0 when the store requires one (cardCheckRules):
  // the name and "Visa ••4242" to match at the counter; never charged
  // Paid on the store's own Square/Stripe: amounts and where the money stands
  payment: orderPayments.paymentView(o.payment),
  card: o.card ? { brand: o.card.brand, last4: o.card.last4 || null, wallet: o.card.wallet || null, name: o.card.name || null, label: cardRules.cardLabel(o.card) } : null,
  estimate: o.estimate,
  estimateIsPartial: !!o.estimateIsPartial,
  status: o.status,
  statusLabel: rules.label(o.status, o.fulfilment && o.fulfilment.mode),
  // A shipped or service order (fulfilmentRules): how it gets there, and the
  // address for the store's team only
  ...(o.fulfilment ? { fulfilment: { mode: o.fulfilment.mode, shippingCents: o.fulfilment.shippingCents || 0, ...(forTeam && o.fulfilment.shipTo ? { shipTo: o.fulfilment.shipTo } : {}), shipToSummary: o.fulfilment.shipTo ? `${o.fulfilment.shipTo.city}, ${o.fulfilment.shipTo.state}` : null } } : {}),
  tracking: o.tracking || null,
  readyAt: o.readyAt || null,
  declineReason: o.declineReason || null,
  createdAt: o.createdAt,
  updatedAt: o.updatedAt
});

const isGuest = (o) => !o.customerId && o.channel === 'web';

const summary = (lines) => lines.map((l) => `${l.qty}× ${l.name}`).join(', ');
const timeText = (iso, timeZone) => {
  try {
    return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: timeZone || 'America/New_York' }).format(new Date(iso));
  } catch (e) { return ''; }
};

// ---------------------------------------------------------------- customer

/**
 * `test`: the store's own team trying it as a customer ("Try it as a
 * customer"): allowed before ordering is switched on, marked TEST, no
 * email and no daily allowance spent. App Review uses it (2026-10-21).
 * Only stores whose owner pays for Business take orders: no comps.
 */
async function place({ customerId, venueId, items, note, pickup, test = false, cardCheckId = null, pay = null }, { db = getFirestore(), now = new Date() } = {}) {
  const { venue, ordering } = await orderableFor({ customerId, venueId, test }, { db });
  const open = await db.collection(ORDERS).where('customerId', '==', customerId).where('status', 'in', [...OPEN]).get();
  if (open.size >= LIMITS.openPerCustomer) {
    throw new ServiceError(429, 'too_many_open', 'You have a few orders in progress. Pick those up first.');
  }
  if (!test) {
    const budget = await dailyBudget.consume('orderPlace', customerId);
    if (!budget.allowed) throw new ServiceError(429, 'order_limit', 'That’s a lot of orders for one day. Try again tomorrow.');
  }

  const userDoc = await db.collection('users').doc(customerId).get();
  const customerName = (userDoc.exists && (userDoc.data().displayName || '').trim()) || 'A customer';
  const made = await createOrder(venue, { ordering, customerId, customerName, channel: 'app', items, note, pickup, test, cardCheckId, pay }, { db, now });
  return view(made.orderId, made.order);
}

/** The store, and its ordering as this customer may use it; throws when they can't order. */
async function orderableFor({ customerId, venueId, test = false }, { db = getFirestore() } = {}) {
  const venue = await loadVenue(db, venueId);
  const live = await isVenueBusinessLive(venue);
  const onTeam = isVenueTeamMember(venue, customerId);
  if (test && !onTeam) throw new ServiceError(403, 'not_your_store', 'Test orders are for the store’s own team.');
  if (test && !live) throw new ServiceError(403, 'business_required', 'Online ordering is part of FavCircles Business.');
  const ordering = test
    ? rules.orderingFor({ ...venue, ordering: { ...(venue.ordering || {}), enabled: true } }, { live })
    : rules.orderingFor(venue, { live });
  if (!ordering) {
    throw new ServiceError(409, test ? 'no_menu' : 'ordering_off',
      test ? 'Add your full menu first; customers order from it.' : 'This store isn’t taking orders in the app right now.');
  }
  if (!test && onTeam) throw new ServiceError(400, 'own_store', 'To try your own store, use “Try it as a customer” in Online ordering.');
  // Shipped and service orders are placed on the store's website (it asks for the address)
  if (ordering.fulfilment && ordering.fulfilment.mode !== fulfilmentRules.MODE.PICKUP) {
    throw new ServiceError(409, 'web_only', 'This store takes orders on its website.');
  }
  return { venue, ordering };
}

/**
 * Paying a store's own Stripe from the app: the held payment for exactly
 * this order (menu prices, the store's tax, the tip), which the card sheet
 * then confirms. The order is placed with its id.
 */
async function startPayment({ customerId, venueId, items, pickup, tip = null, test = false }, { db = getFirestore(), now = new Date() } = {}) {
  const { venue, ordering } = await orderableFor({ customerId, venueId, test }, { db });
  if (!ordering.payment || ordering.payment.provider !== 'stripe') throw new ServiceError(409, 'not_needed', 'This store doesn’t need that step.');
  const priced = rules.priceCart(venue.storefront.menu, items);
  rules.pickupFor(pickup, { leadMinutes: ordering.leadMinutes, now });
  return orderPayments.prepareIntent({ venue, payment: ordering.payment, lines: priced.lines, tip, requester: cardRules.requesterOf({ customerId }) }, { db, now });
}

/**
 * Step one of ordering from a store that asks for a card: the cart and
 * pickup time are checked first (no Stripe call for an order that would be
 * refused anyway), then a $0 card check starts. The app confirms it with
 * Apple Pay and sends its id with the order.
 */
async function startCardCheck({ customerId, venueId, items, pickup, test = false }, { db = getFirestore(), now = new Date() } = {}) {
  const { venue, ordering } = await orderableFor({ customerId, venueId, test }, { db });
  if (!ordering.requireCard && !test) throw new ServiceError(409, 'card_not_needed', 'This store doesn’t need a card. Place the order.');
  rules.priceCart(venue.storefront.menu, items);
  rules.pickupFor(pickup, { leadMinutes: ordering.leadMinutes, now });
  return require('./cardCheckService').start({ venueId: venue.venueId, requester: cardRules.requesterOf({ customerId }), channel: 'app' }, { db, now });
}

/**
 * The part of placing an order that doesn't care who's ordering: price the
 * cart from the menu, check the pickup time, write the doc, tell the team.
 * `place` (app, signed in) and webOrderService.placeGuest (web, no account)
 * both end here. `ordering` is the store's live setting (rules.orderingFor).
 */
async function createOrder(venue, { ordering, customerId = null, customerName, customer = null, guestKey = null, channel = 'app', items, note, pickup, shipTo = null, test = false, cardCheckId = null, pay = null }, { db = getFirestore(), now = new Date() } = {}) {
  if (!ordering) throw new ServiceError(409, 'ordering_off', 'This store isn’t taking orders right now.');
  const priced = rules.priceCart(venue.storefront.menu, items);
  // Pickup has a time; a shipped order has an address; a service order has neither
  const mode = (ordering.fulfilment && ordering.fulfilment.mode) || fulfilmentRules.MODE.PICKUP;
  const counter = mode === fulfilmentRules.MODE.PICKUP;
  const when = counter ? rules.pickupFor(pickup, { leadMinutes: ordering.leadMinutes, now }) : { asap: true, at: null };
  const sendTo = mode === fulfilmentRules.MODE.SHIP ? fulfilmentRules.shipToFor(shipTo) : null;
  const ref = db.collection(ORDERS).doc();
  // Every way in (app, web guest) ends here, so this is the one gate: a
  // store that requires a card gets no order without a passed, unused check.
  // A store's own test order may skip it, or run it to see how it works.
  let card = null;
  // Paid on the store's own Square/Stripe: hold the card there now (tests
  // too: the store's team sees the real flow, and the hold is released when
  // they decline or the order expires)
  let payment = null;
  if (ordering.payment) {
    if (!pay || !pay.client) {
      throw new ServiceError(409, 'payment_required', channel === 'app'
        ? 'This store takes payment when you order. Update FavCircles to order here.'
        : 'Add your card to pay for the order.');
    }
    const held = await orderPayments.holdForOrder({
      venue, payment: ordering.payment, lines: priced.lines, tip: pay.tip || null, client: pay.client, orderRef: ref.id, customerName,
      requester: cardRules.requesterOf({ customerId, guestKey }),
      customerIp: pay.customerIp || null,
      pickup: when, note: String(note || '').trim().slice(0, LIMITS.orderNote) || null
    }, { db });
    payment = held.payment;
    card = { ...held.card, verifiedAt: now.toISOString() };
  } else if ((ordering.requireCard && !test) || cardCheckId) {
    if (!cardCheckId) {
      throw new ServiceError(409, 'card_required', channel === 'app'
        ? 'This store asks for a card with each order. Update FavCircles to order here.'
        : 'This store asks for a card with each order. Add your card, then place the order.');
    }
    card = await require('./cardCheckService').consume({
      setupIntentId: cardCheckId, venueId: venue.venueId, requester: cardRules.requesterOf({ customerId, guestKey }), orderId: ref.id
    }, { db, now });
  }
  const order = {
    venueId: venue.venueId,
    venueName: venue.name || venue.placeName || 'the store',
    globalPlaceId: venue.globalPlaceId || null,
    timeZone: venue.timeZone || null,
    team: team(venue),
    customerId,
    customerName,
    channel,
    ...(customer ? { customer } : {}),
    ...(guestKey ? { guestKey } : {}),
    lines: priced.lines,
    note: String(note || '').trim().slice(0, LIMITS.orderNote) || null,
    pickup: when,
    ...(counter ? {} : { fulfilment: { mode, shippingCents: (ordering.fulfilment && ordering.fulfilment.shippingCents) || 0, ...(sendTo ? { shipTo: sendTo } : {}) } }),
    estimate: priced.estimate,
    estimateIsPartial: priced.estimateIsPartial,
    ...(card ? { card } : {}),
    ...(payment ? { payment } : {}),
    status: STATUS.PLACED,
    test: test === true,
    history: [{ status: STATUS.PLACED, at: now.toISOString(), by: customerId || 'guest' }],
    createdAt: now.toISOString(),
    updatedAt: now.toISOString()
  };
  try {
    await ref.set(order);
  } catch (e) {
    // The card was held for an order that never got written: let it go
    if (payment) await orderPayments.releaseQuietly(venue.venueId, payment.paymentId, { db });
    throw e;
  }
  notifyTeamOfNewOrder(db, ref.id, order).catch((e) => console.error('order: team notice failed', e.message));
  return { orderId: ref.id, order };
}

/** How many of the customer's orders My Orders reads, and shows per list. */
const MINE_SCAN = 200;
const MINE_SHOWN = 30;

/** Hidden from the customer's own My Orders (never from the store). */
const isHiddenByCustomer = (o) => !!(o && o.customerHiddenAt);

/**
 * The customer's orders for My Orders, newest first: the newest 30 they
 * haven't hidden, plus how many are hidden ("Show hidden orders"). With
 * `hidden: true`, the hidden ones instead. Filtered in memory over the
 * newest 200 so no extra index is needed and hiding never pulls an older
 * order into view in place of a newer one.
 */
async function mineWithHidden(customerId, { hidden = false, db = getFirestore() } = {}) {
  const snap = await db.collection(ORDERS).where('customerId', '==', customerId).orderBy('createdAt', 'desc').limit(MINE_SCAN).get();
  const rows = snap.docs.map((d) => ({ id: d.id, o: d.data() }));
  const hiddenRows = rows.filter((r) => isHiddenByCustomer(r.o));
  const list = hidden ? hiddenRows : rows.filter((r) => !isHiddenByCustomer(r.o));
  return { orders: list.slice(0, MINE_SHOWN).map((r) => view(r.id, r.o)), hiddenCount: hiddenRows.length };
}

async function mine(customerId, opts = {}) {
  return (await mineWithHidden(customerId, opts)).orders;
}

/**
 * Hide (or bring back) one finished order on the customer's My Orders
 * (Wes, 2026-12-08). Only a mark on the order: the store's record, the
 * receipt and any points are untouched. Open orders can't be hidden; the
 * customer still needs their status. Opening it by id still works.
 */
async function setHidden(orderId, customerId, hidden, { db = getFirestore() } = {}) {
  const ref = db.collection(ORDERS).doc(String(orderId || ''));
  const doc = await ref.get();
  const o = doc.exists ? doc.data() : null;
  if (!o || !isSameUser(o.customerId, customerId)) throw new ServiceError(404, 'order_not_found', 'That order wasn’t found.');
  if (hidden && rules.OPEN.has(o.status)) {
    throw new ServiceError(409, 'order_open', 'This order is still open. You can hide it once it’s picked up or closed.');
  }
  await ref.update({ customerHiddenAt: hidden ? new Date().toISOString() : null });
  return view(doc.id, { ...o, customerHiddenAt: hidden ? 'x' : null });
}

/** "Clear earlier orders": hides every finished order the customer has. */
async function hideEarlier(customerId, { db = getFirestore() } = {}) {
  const snap = await db.collection(ORDERS).where('customerId', '==', customerId).get();
  const at = new Date().toISOString();
  const targets = snap.docs.filter((d) => !rules.OPEN.has(d.data().status) && !isHiddenByCustomer(d.data()));
  for (let i = 0; i < targets.length; i += 400) {
    const batch = db.batch();
    targets.slice(i, i + 400).forEach((d) => batch.update(d.ref, { customerHiddenAt: at }));
    await batch.commit();
  }
  return { hidden: targets.length };
}

/**
 * The customer's open orders at one store, newest first, for the store's
 * place page: a banner per order so the status is one tap away after the
 * first screen is gone, and two orders never hide each other (Wes,
 * 2026-10-28). Open orders are capped at 3 per customer, so the status
 * filter keeps this to a handful of docs.
 */
async function openOrdersAtVenue(customerId, venueId, { db = getFirestore() } = {}) {
  const snap = await db.collection(ORDERS)
    .where('customerId', '==', customerId)
    .where('status', 'in', [...OPEN])
    .get();
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((o) => o.venueId === venueId)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .map((o) => view(o.id, o));
}

/** Whether `uid` is the store's owner or one of its managers right now (false when the store is gone). */
async function isOnTeamNow(db, venueId, uid) {
  if (!venueId || !uid) return false;
  const doc = await db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(String(venueId)).get();
  return doc.exists && isVenueTeamMember({ venueId: doc.id, ...doc.data() }, uid);
}

/** One order, for its customer or the store's team. */
async function get(orderId, viewerId, { db = getFirestore() } = {}) {
  const doc = await db.collection(ORDERS).doc(String(orderId || '')).get();
  if (!doc.exists) throw new ServiceError(404, 'order_not_found', 'That order wasn’t found.');
  const o = doc.data();
  const isCustomer = isSameUser(o.customerId, viewerId);
  // The store's team as it is NOW, read from the store: `o.team` is who was
  // on it when the order was placed, so a manager removed since could still
  // open old orders (and the customer's contact details) by id
  // (security review 2026-12-18). A customer who was never on the team
  // costs no extra read.
  const wasOnTeam = (o.team || []).some((id) => isSameUser(id, viewerId));
  const onTeam = (!isCustomer || wasOnTeam) && await isOnTeamNow(db, o.venueId, viewerId);
  const allowed = isCustomer || onTeam;
  if (!allowed) throw new ServiceError(404, 'order_not_found', 'That order wasn’t found.');
  const users = onTeam && o.customerId ? await fetchUsersById([o.customerId]) : null;
  return view(doc.id, o, { forTeam: onTeam, users });
}

async function cancel(orderId, customerId, { db = getFirestore() } = {}) {
  return act(orderId, 'cancel', { by: 'customer', actorId: customerId, db });
}

/** The customer has the order in hand: it leaves their page and the store's board. */
async function pickedUp(orderId, customerId, { db = getFirestore() } = {}) {
  return act(orderId, 'picked_up', { by: 'customer', actorId: customerId, db });
}

/** A web guest cancels (the caller verified the order's token). */
async function cancelAsGuest(orderId, { db = getFirestore() } = {}) {
  return act(orderId, 'cancel', { by: 'customer', asGuest: true, actorId: 'guest', db });
}

// ------------------------------------------------------------------- store

/**
 * Orders waiting for the store to accept them: the owner bar on the place
 * page and the profile's store icon show it (2026-10-23). 0 when ordering is
 * off or the count can't be read: it's a nudge, never a blocker.
 */
async function newCount(venue, { db = getFirestore() } = {}) {
  if (!venue || !venue.ordering || venue.ordering.enabled !== true) return 0;
  try {
    const snap = await db.collection(ORDERS)
      .where('venueId', '==', venue.venueId || venue.id)
      .where('status', '==', STATUS.PLACED).get();
    return snap.size;
  } catch (e) {
    console.warn('New-order count failed:', e.message);
    return 0;
  }
}

async function forVenue(venueId, { db = getFirestore(), open = true } = {}) {
  let q = db.collection(ORDERS).where('venueId', '==', venueId);
  q = open ? q.where('status', 'in', [...OPEN]) : q.orderBy('createdAt', 'desc').limit(50);
  const snap = await q.get();
  // The customers' current names, one batched read for the queue
  const users = await fetchUsersById(snap.docs.map((d) => d.data().customerId));
  const list = snap.docs.map((d) => view(d.id, d.data(), { forTeam: true, users }));
  // Oldest waiting first: the counter works through them in order
  return open ? list.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))) : list;
}

/**
 * The store moves an order on: accept (with minutes until ready), ready,
 * picked_up, decline (with an optional reason). `venueId` must be the
 * order's store (the route already checked the caller is on its team).
 */
async function storeAction(venueId, orderId, action, { actorId, readyInMinutes, reason, tracking, db = getFirestore() } = {}) {
  return act(orderId, action, { by: 'store', venueId, actorId, readyInMinutes, reason, tracking, db });
}

async function act(orderId, action, { by, asGuest = false, venueId, actorId, readyInMinutes, reason, tracking = null, db, now = new Date() }) {
  const ref = db.collection(ORDERS).doc(String(orderId || ''));
  const result = await db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists) throw new ServiceError(404, 'order_not_found', 'That order wasn’t found.');
    const o = doc.data();
    const customerOk = asGuest ? isGuest(o) : isSameUser(o.customerId, actorId);
    if (by === 'customer' && !customerOk) throw new ServiceError(404, 'order_not_found', 'That order wasn’t found.');
    if (by === 'store' && o.venueId !== venueId) throw new ServiceError(404, 'order_not_found', 'That order wasn’t found.');
    const to = rules.transition(o, action, by);
    const patch = { status: to, updatedAt: now.toISOString(), history: [...(o.history || []), { status: to, at: now.toISOString(), by: actorId }] };
    const shipped = o.fulfilment && o.fulfilment.mode !== fulfilmentRules.MODE.PICKUP;
    // The store's words when it marks a shipped order: the carrier and tracking number
    if (shipped && action === 'picked_up') patch.tracking = String(tracking || '').replace(/\s+/g, ' ').trim().slice(0, fulfilmentRules.LIMITS.tracking) || null;
    if (action === 'accept' && !shipped) {
      const minutes = Math.min(LIMITS.maxReadyMinutes, Math.max(0, Math.round(Number(readyInMinutes) || 0)));
      const base = o.pickup && !o.pickup.asap && o.pickup.at ? new Date(o.pickup.at) : now;
      patch.readyAt = new Date(Math.max(base.getTime(), now.getTime() + minutes * 60000)).toISOString();
    }
    if (action === 'decline') patch.declineReason = String(reason || '').trim().slice(0, 200) || null;
    // The money step is marked in this same transaction (paymentRules.beginMoneyStep)
    const money = require('../payments/paymentRules').beginMoneyStep(o.payment, action, { now });
    if (money.step) patch.payment = money.payment;
    tx.update(ref, patch);
    return { id: doc.id, order: { ...o, ...patch } };
  });
  // Charge or release money held on the store's account (services/payments)
  if (result.order.payment) {
    result.order.payment = await orderPayments.settle(result.id, result.order, action, { db, now, notifyTeam: (id, order) => notifyChargeFailed(id, order, db) });
  }
  await notifyStep(result.id, result.order, action, by, db);
  return view(result.id, result.order, { forTeam: by === 'store' });
}

// --------------------------------------------------------------- settings

/** Owner turns ordering on/off and sets the usual prep time (Business). */
/**
 * `requireCard` left out (an app from before the card check) keeps what the
 * store had, so saving prep time from an old build never turns it off.
 */
function normalizeSettings(input = {}, existing = {}) {
  const lead = Math.round(Number(input.leadMinutes));
  return {
    enabled: input.enabled === true,
    leadMinutes: Number.isFinite(lead) ? Math.min(120, Math.max(5, lead)) : rules.DEFAULT_LEAD_MINUTES,
    note: String(input.note || '').trim().slice(0, 200) || null,
    requireCard: input.requireCard === undefined ? (existing && existing.requireCard === true) : input.requireCard === true,
    updatedAt: nowIso()
  };
}

const cardCheckSetting = (venue, opts) => cardRules.setting(venue, opts);

async function saveSettings(venue, input, { db = getFirestore(), isSuperUser = false } = {}) {
  const existing = venue.ordering || {};
  const value = normalizeSettings(input, existing);
  // How orders reach customers (fulfilmentRules): only when sent, so an app
  // that doesn't know about it never resets it
  const fulfilment = input && input.fulfilment ? fulfilmentRules.normalizeFulfilment(input.fulfilment, venue) : null;
  const sections = (venue.storefront && venue.storefront.menu && venue.storefront.menu.sections) || [];
  if (value.enabled && !sections.some((s) => (s.items || []).length)) {
    throw new ServiceError(400, 'no_menu', 'Add your full menu first; customers order from it.');
  }
  const changingCard = value.requireCard !== (existing.requireCard === true);
  if (changingCard && !cardRules.canConfigure({ isSuperUser, stripeReady: rules.stripeConfigured() })) {
    // Turning it OFF is always allowed, so a store is never stuck asking for cards
    if (value.requireCard) throw new ServiceError(403, 'card_check_unavailable', 'Requiring a card isn’t available for your store yet.');
  }
  // Field by field: writing the whole `ordering` map wiped ordering.payment,
  // so a manager saving prep time turned online payment off (review 2026-12-08)
  await db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(venue.venueId).update({
    'ordering.enabled': value.enabled, 'ordering.leadMinutes': value.leadMinutes, 'ordering.note': value.note,
    'ordering.requireCard': value.requireCard, 'ordering.updatedAt': value.updatedAt, updatedAt: nowIso(),
    ...(fulfilment ? { 'ordering.fulfilment': fulfilment } : {})
  });
  // Apple Pay on the store's own web address needs it registered with Stripe
  if (value.requireCard && changingCard) require('./cardCheckService').registerStoreDomain(venue).catch(() => {});
  return { ...value, fulfilment: fulfilmentRules.fulfilmentFor({ ...venue, ordering: { ...existing, ...(fulfilment ? { fulfilment } : {}) } }), cardCheck: cardCheckSetting({ ...venue, ordering: value }, { isSuperUser }) };
}

// ---------------------------------------------------------------- notices

async function notifyTeamOfNewOrder(db, orderId, o) {
  const when = o.pickup.asap ? 'as soon as possible' : `at ${timeText(o.pickup.at, o.timeZone)}`;
  const web = isGuest(o);
  const title = `${o.test ? 'Test order' : (web ? 'New web order' : 'New order')}: ${o.customerName}`;
  const cardLine = o.card ? ` Card checked: ${cardRules.cardLabel(o.card)}${o.card.name ? `, ${o.card.name}` : ''}.` : '';
  const mode = o.fulfilment && o.fulfilment.mode;
  // A shipped order says where it goes; a service order says to get in touch
  const how = mode === fulfilmentRules.MODE.SHIP ? `Ship to ${fulfilmentRules.addressLine(o.fulfilment.shipTo)}`
    : mode === fulfilmentRules.MODE.SERVICE ? 'Service order' : `Pickup ${when}`;
  const answerIn = mode ? `${fulfilmentRules.LIMITS.answerHours / 24} days` : '30 minutes';
  const body = `${summary(o.lines)}. ${how}.${web && o.customer && o.customer.phone ? ` Call ${o.customer.phone}.` : ''}${cardLine} Tap to accept.`;
  for (const uid of o.team) {
    sendInBackground(uid, { type: 'order_new', title, body, data: { orderId, venueId: o.venueId } }, 'order_new');
  }
  // Email too: a counter may not have the app open (Wes: push + email).
  // Not for a test order the owner just placed themselves.
  if (o.test) return;
  const emailService = require('../emailService');
  const docs = await Promise.all(o.team.map((uid) => db.collection('users').doc(uid).get()));
  const rows = o.lines.map((l) => `<tr><td style="padding:4px 12px 4px 0">${l.qty}×</td><td style="padding:4px 12px 4px 0"><b>${escapeHtml(l.name)}</b>${l.note ? `<br><i>${escapeHtml(l.note)}</i>` : ''}</td><td style="padding:4px 0;text-align:right">${escapeHtml(l.price || '')}</td></tr>`).join('');
  const estimate = require('../payments/paymentRules').teamPayLine(o.payment, { estimate: o.estimate, estimateIsPartial: o.estimateIsPartial });
  const html = `<div style="font-family:-apple-system,Helvetica,Arial,sans-serif;max-width:520px">
<h2 style="margin:0 0 6px">New ${web ? 'web ' : ''}order from ${escapeHtml(o.customerName)}</h2>
<p style="margin:0 0 14px;color:#555">${escapeHtml(o.venueName)} · ${escapeHtml(mode ? how : `pickup ${when}`)}${web && o.customer && o.customer.phone ? ` · call ${escapeHtml(o.customer.phone)}` : ''}</p>
<table style="border-collapse:collapse;font-size:15px">${rows}</table>
${o.note ? `<p style="margin:14px 0 0"><b>Note:</b> ${escapeHtml(o.note)}</p>` : ''}
<p style="margin:14px 0">${escapeHtml(estimate)}</p>
${o.card ? `<p style="margin:14px 0">✓ <b>Card checked:</b> ${escapeHtml(cardRules.cardLabel(o.card))}${o.card.name ? ` · ${escapeHtml(o.card.name)}` : ''}. Nothing was charged; they pay at the counter.</p>` : ''}
<p style="margin:18px 0"><b>${mode ? 'To accept it, ask your AI assistant “show my store’s orders”, or open FavCircles' : 'Open FavCircles to accept it'}</b> (your store → Orders). If nobody answers in ${answerIn}, the customer is told the order wasn’t taken.</p>
</div>`;
  const text = `New order from ${o.customerName} (${o.venueName}), ${mode ? how : `pickup ${when}`}\n${o.lines.map((l) => `${l.qty}x ${l.name}${l.note ? ` (${l.note})` : ''} ${l.price || ''}`).join('\n')}${o.note ? `\nNote: ${o.note}` : ''}\n${estimate}${o.card ? `\nCard checked: ${cardRules.cardLabel(o.card)}${o.card.name ? `, ${o.card.name}` : ''} (not charged).` : ''}\n${mode ? 'To accept it, ask your AI assistant "show my store\'s orders", or open FavCircles' : 'Open FavCircles to accept it'} (your store -> Orders).`;
  for (const d of docs) {
    const email = d.exists && d.data().email;
    if (!email) continue;
    await emailService.sendEmail({ to: email, subject: `New FavCircles order: ${summary(o.lines).slice(0, 80)}`, html, text })
      .catch((e) => console.error('order email failed', e.message));
  }
}

/**
 * Who hears about an order on the store's side: the store's team as it is
 * NOW (owner + managers), read from the store. `o.team` is who was on it
 * when the order was placed, so a manager removed since kept getting the
 * customer's name and order in pushes (security audit 2026-12-18).
 * A store that is gone has nobody to tell. If the store can't be read at
 * all, the saved list is used: a counter that never hears "cancelled" makes
 * an order nobody collects.
 */
async function currentTeam(db, o) {
  try {
    const doc = await db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(String(o.venueId || '')).get();
    return doc.exists ? team({ venueId: doc.id, ...doc.data() }) : [];
  } catch (error) {
    console.error('order: could not read the store’s team, using the saved one:', error.message);
    return Array.isArray(o.team) ? o.team : [];
  }
}

/** Fire-and-forget: `send(uid)` for each person on the store's current team. */
function tellTeam(db, o, send) {
  return currentTeam(db, o)
    .then((ids) => { for (const uid of ids) send(uid); })
    .catch((e) => console.error('order: team notice failed', e.message));
}

/** A held card didn't charge: the counter collects in person. */
function notifyChargeFailed(orderId, o, db = getFirestore()) {
  return tellTeam(db, o, (uid) => {
    sendInBackground(uid, { type: 'order_new', title: `Payment didn’t go through: ${o.customerName}`, body: 'Collect payment at the counter for this order.', data: { orderId, venueId: o.venueId, status: o.status } }, 'order_new');
  });
}

function notifyStep(orderId, o, action, by = 'store', db = getFirestore()) {
  const place = o.venueName;
  // Where the money stands for an order paid online, or "Pay at pickup."
  const mode = (o.fulfilment && o.fulfilment.mode) || null;
  const payLine = require('../payments/paymentRules').customerPayLine(o.payment, { mode });
  // A shipped or service order: no counter, no ready time (fulfilmentRules)
  const away = mode === fulfilmentRules.MODE.SHIP ? {
    accept: { title: `${place} accepted your order`, body: `It’s being packed. ${payLine}`.trim() },
    picked_up: by === 'store' ? { title: `Your order from ${place} has shipped`, body: o.tracking ? `Tracking: ${o.tracking}` : 'It’s on its way.' } : null,
    expire: { title: `${place} didn’t answer your order`, body: 'It wasn’t taken, and nothing was charged.' }
  } : mode === fulfilmentRules.MODE.SERVICE ? {
    accept: { title: `${place} confirmed your order`, body: `They’ll be in touch to arrange it. ${payLine}`.trim() },
    picked_up: by === 'store' ? { title: `${place} marked your order completed`, body: 'Thanks for your order.' } : null,
    expire: { title: `${place} didn’t answer your order`, body: 'It wasn’t taken, and nothing was charged.' }
  } : {};
  const notice = Object.prototype.hasOwnProperty.call(away, action) ? away[action] : {
    accept: { title: `${place} accepted your order`, body: `Ready around ${timeText(o.readyAt, o.timeZone)}. ${payLine}`.trim() },
    ready: { title: `Your order is ready at ${place}`, body: o.payment && o.payment.status === 'charged' ? 'Head to the counter to pick it up. It’s paid.' : 'Head to the counter to pick it up and pay.' },
    decline: { title: `${place} couldn’t take your order`, body: [o.declineReason || 'They can’t make it right now.', o.payment ? payLine : ''].filter(Boolean).join(' ') },
    // The counter marking it needs no notice; the customer marking it tells
    // the counter the order is off their board
    picked_up: by === 'customer' ? { team: true, title: `Picked up: ${o.customerName}`, body: `${summary(o.lines)}. The customer has it.` } : null,
    cancel: { team: true, title: `Order cancelled: ${o.customerName}`, body: `${summary(o.lines)}. No need to make it.` },
    expire: { title: `${place} didn’t answer your order`, body: 'It wasn’t taken, so don’t head over for it. Try calling the store.' }
  }[action];
  if (!notice) return;
  const data = { orderId, venueId: o.venueId, status: o.status };
  if (notice.team) {
    // Returned so the caller can wait for the one store read (it never rejects)
    return tellTeam(db, o, (uid) => sendInBackground(uid, { type: 'order_new', title: notice.title, body: notice.body, data }, 'order_cancel'));
  } else if (o.customerId) {
    sendInBackground(o.customerId, { type: 'order_update', title: notice.title, body: notice.body, data }, 'order_update');
  } else if (isGuest(o) && o.customer && o.customer.email) {
    // A web guest has no app to push to: the same step, by email
    require('./orderEmails').sendGuestStep(orderId, o, action, notice)
      .catch((e) => console.error('order: guest email failed', e.message));
  }
}

// ------------------------------------------------------------------ sweep

/** Placed orders nobody answered in 30 min expire (customer told); ready
 * orders nobody closed in 12 h are closed quietly. */
async function sweep({ db = getFirestore(), now = new Date() } = {}) {
  let expired = 0; let closed = 0;
  const answerBy = new Date(now.getTime() - LIMITS.answerMinutes * 60000).toISOString();
  const stale = await db.collection(ORDERS).where('status', '==', STATUS.PLACED).where('createdAt', '<=', answerBy).limit(200).get();
  for (const doc of stale.docs) {
    // A shipped or service order waits days for the store, not minutes (fulfilmentRules)
    const d = doc.data();
    const waitMinutes = fulfilmentRules.answerMinutes(d.fulfilment && d.fulfilment.mode, LIMITS.answerMinutes);
    if (waitMinutes > LIMITS.answerMinutes && Date.parse(d.createdAt) > now.getTime() - waitMinutes * 60000) continue;
    // Re-read inside a transaction: the store may have accepted it since the
    // query (security review 2026-12-08: an accepted, charged order was being
    // overwritten as expired)
    const moved = await sweepOne(db, doc.ref, STATUS.PLACED, STATUS.EXPIRED, 'expire', now).catch((e) => { console.error('order sweep:', doc.id, e.message); return null; });
    if (!moved) continue;
    if (moved.payment) moved.payment = await orderPayments.settle(doc.id, moved, 'expire', { db, now });
    await notifyStep(doc.id, moved, 'expire', 'store', db);
    expired += 1;
  }
  const closeBy = new Date(now.getTime() - LIMITS.closeReadyAfterHours * 3600000).toISOString();
  const ready = await db.collection(ORDERS).where('status', '==', STATUS.READY).where('updatedAt', '<=', closeBy).limit(200).get();
  for (const doc of ready.docs) {
    const moved = await sweepOne(db, doc.ref, STATUS.READY, STATUS.PICKED_UP, 'picked_up', now).catch((e) => { console.error('order sweep:', doc.id, e.message); return null; });
    if (!moved) continue;
    // A ready order nobody closed was picked up: its held card is charged
    if (moved.payment) await orderPayments.settle(doc.id, moved, 'picked_up', { db, now, notifyTeam: (id, order) => notifyChargeFailed(id, order, db) });
    closed += 1;
  }
  // Payments a restart left "on their way" are finished from the provider's state
  const stuck = await orderPayments.reconcileStuck({ db, now }).catch((e) => { console.error('payment reconcile failed', e.message); return {}; });
  // The store's waitlist ages out on the same sweep (services/waitlistService)
  const waitlist = await require('../waitlistService').sweep({ now }).catch((e) => { console.error('waitlist sweep failed', e.message); return {}; });
  // Card checks nobody used are canceled at Stripe (cardCheckService)
  const checks = await require('./cardCheckService').sweep({ db, now }).catch((e) => { console.error('card check sweep failed', e.message); return {}; });
  // Stripe payments started for orders nobody placed are cancelled on the store's account
  const intents = await orderPayments.sweepIntents({ db, now }).catch((e) => { console.error('pay intent sweep failed', e.message); return {}; });
  return { expired, closed, ...waitlist, ...checks, ...intents, ...stuck };
}

/**
 * One order moved by the sweep, in a transaction that re-checks its status
 * and marks its money step; null when it moved on meanwhile (or its payment
 * is mid-step: the next sweep gets it). Returns the order as written.
 */
async function sweepOne(db, ref, from, to, action, now) {
  return db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists) return null;
    const o = doc.data();
    if (o.status !== from) return null;
    const rulesP = require('../payments/paymentRules');
    if (o.payment && rulesP.IN_FLIGHT.has(o.payment.status)) return null;
    const patch = { status: to, updatedAt: now.toISOString(), history: [...(o.history || []), { status: to, at: now.toISOString(), by: 'system' }] };
    const money = rulesP.beginMoneyStep(o.payment, action, { now });
    if (money.step) patch.payment = money.payment;
    tx.update(ref, patch);
    return { ...o, ...patch };
  });
}

module.exports = { ORDERS, view, isGuest, loadVenue, createOrder, place, orderableFor, startCardCheck, startPayment, cardCheckSetting, mine, mineWithHidden, setHidden, hideEarlier, isHiddenByCustomer, openOrdersAtVenue, get, cancel, pickedUp, cancelAsGuest, newCount, forVenue, storeAction, normalizeSettings, saveSettings, sweep, timeText, summary };
