// services/storeWidgetWindow.js
//
// A store's own widget is free for 90 days from the day it was created,
// then part of FavCircles Business (2026-11-30). Loyalty comes with the
// widget (Wes, 2026-11-30: "yes loyalty should come with the widget"):
// while the widget is on and inside those 90 days, the store's loyalty
// program is live too (register scans, offers, codes, the widget's
// specials and next reward). After that, Business keeps it running.
//
// Pure and dependency-free so ownerSubscriptionService (which decides
// whether loyalty is live) and storeWidgetService can both use it without
// requiring each other.

const FREE_DAYS = 90;
const FREE_MS = FREE_DAYS * 24 * 60 * 60 * 1000;

/** ISO end of the free window, or null when the widget was never created. */
function freeUntil(venue) {
  const config = venue && venue.storeWidget && typeof venue.storeWidget === 'object' ? venue.storeWidget : null;
  const created = config && config.createdAt ? Date.parse(config.createdAt) : NaN;
  return Number.isFinite(created) ? new Date(created + FREE_MS).toISOString() : null;
}

/** The widget is on and still inside its free 90 days. */
function isWidgetLoyaltyWindow(venue, now = Date.now()) {
  if (!venue || !venue.storeWidget || venue.storeWidget.enabled !== true || venue.active === false) return false;
  const until = freeUntil(venue);
  return !!until && now < Date.parse(until);
}

module.exports = { FREE_DAYS, FREE_MS, freeUntil, isWidgetLoyaltyWindow };
