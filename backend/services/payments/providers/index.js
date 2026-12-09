// backend/services/payments/providers/index.js — the store payment systems
// FavCircles connects to (phase 2 of online ordering). Each adapter has the
// shape documented in stripeConnect.js; one that isn't built or configured
// yet says so instead of half-working.
const { ServiceError } = require('../../../utils/serviceError');

const ADAPTERS = {
  stripe: () => require('./stripeConnect'),
  square: () => require('./square'),
  clover: () => require('./clover')
};
// Square and Stripe only for now (Wes, 2026-12-05: "Let's do square and
// stripe for now. The others we won't integrate with right now."). Clover
// and Toast need their own approvals first; see the commit log.

const LABELS = { square: 'Square', stripe: 'Stripe', clover: 'Clover' };

function adapter(provider) {
  const load = ADAPTERS[provider];
  if (!load) throw new ServiceError(404, 'pos_not_supported', `${LABELS[provider] || 'That payment system'} isn’t connected to FavCircles yet.`);
  const a = load();
  if (!a.isConfigured()) throw new ServiceError(503, 'pos_unavailable', `Connecting ${LABELS[provider]} isn’t available right now.`);
  return a;
}

/** Which systems a store can connect today, for the settings screen. */
const available = () => Object.keys(LABELS).map((key) => {
  let ready = false;
  try { ready = !!ADAPTERS[key] && ADAPTERS[key]().isConfigured(); } catch (e) { ready = false; }
  return { key, label: LABELS[key], ready };
});

module.exports = { adapter, available, LABELS };
