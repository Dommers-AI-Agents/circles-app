// backend/services/onlineStore/storeState.js — where an online store stands
// (Wes, 2026-12-16: any owner, with or without a physical address, creates a
// store through their AI assistant, builds its website, previews it at
// <name>.favcircles.com, then pays for FavCircles Business to go live on
// their own domain and take payments).
//
// ONE rule, asked by everything: the page, the sitemap, ordering, payments,
// domain requests and the owner's checklist.
//
//   created (pending)  a person at FavCircles hasn't looked yet: only the
//                      owner's preview link opens the site
//   approved, unpaid   the site opens for anyone with the address, marked
//                      "Preview" and hidden from search; nothing can be sold
//   approved, paid     live: search engines, orders, card payments, a domain
//   declined           as pending, for good
//
// "Paid" means money has actually been paid for Business. A free period
// (Apple's free months, any trial) is not paid: a domain costs us money and
// card payments need a store that has committed.
// Pure. Switch: ONLINE_STORES=1.

const STATUS = { PENDING: 'pending', APPROVED: 'approved', DECLINED: 'declined' };
const PAID_STATUSES = ['active', 'grace_period'];

const enabled = (env = process.env) => env.ONLINE_STORES === '1';

/** A store made through the online-store path (it carries its own profile and approval). */
const isOnlineStore = (venue) => !!(venue && venue.onlineStore && typeof venue.onlineStore === 'object' && venue.onlineStore.status);

/**
 * The owner has really paid for Business: an active subscription that is not
 * in a free period. Staff grants (super-user, manually verified) count: they
 * are how a store is comped on purpose. A card subscription counts once its
 * first invoice with money on it is paid (ownerFirstPaidAt).
 */
function paidBusiness(owner, { now = new Date() } = {}) {
  if (!owner) return false;
  if (owner.isSuperUser === true || owner.ownerManuallyVerified === true) return true;
  if (!PAID_STATUSES.includes(owner.ownerSubscriptionStatus)) return false;
  const expiry = owner.ownerSubscriptionExpiryDate ? new Date(owner.ownerSubscriptionExpiryDate) : null;
  if (expiry && !(expiry > now)) return false;
  if (owner.ownerSubscriptionSource === 'stripe') return !!owner.ownerFirstPaidAt;
  return true;
}

/**
 * What a store may do right now.
 *   online            made through the online-store path
 *   status            pending | approved | declined (null for other stores)
 *   reachable         its address opens for anyone (false = owner's preview link only)
 *   preview           shown with the "Preview" note
 *   indexable         search engines and the sitemap may list it
 *   canSell           it may take orders and card payments
 *   canRequestDomain  it may ask for its own domain
 * A store that isn't an online store keeps today's rules: `canSell` and
 * `canRequestDomain` follow `paid`, the rest is open.
 */
function storeState(venue, owner, { now = new Date() } = {}) {
  const paid = paidBusiness(owner, { now });
  if (!isOnlineStore(venue)) {
    return { online: false, status: null, paid, reachable: true, preview: false, indexable: true, canSell: null, canRequestDomain: paid };
  }
  const status = Object.values(STATUS).includes(venue.onlineStore.status) ? venue.onlineStore.status : STATUS.PENDING;
  const approved = status === STATUS.APPROVED;
  return {
    online: true,
    status,
    paid,
    reachable: approved,
    preview: !(approved && paid),
    indexable: approved && paid,
    canSell: approved && paid,
    canRequestDomain: approved && paid
  };
}

/**
 * An online store nobody at FavCircles has approved (or that was declined):
 * no public page of any kind may show it (its website, its window-code page,
 * its widget's install page). Creating a store is free, so approval is the
 * only thing between a made-up name and the public.
 */
const hiddenFromPublic = (venue) => isOnlineStore(venue) && venue.onlineStore.status !== STATUS.APPROVED;

/** What the owner is told comes next, in order. */
function nextStep(state) {
  if (!state.online) return null;
  if (state.status === STATUS.DECLINED) return 'declined';
  if (state.status === STATUS.PENDING) return 'waiting_for_approval';
  if (!state.paid) return 'subscribe';
  return 'live';
}

module.exports = { STATUS, enabled, isOnlineStore, hiddenFromPublic, paidBusiness, storeState, nextStep };
