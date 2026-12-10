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

// Toast has no adapter yet: it shows as coming soon until Toast approves
// FavCircles as a partner (Wes, 2026-12-10: "Coming soon for toast as well")
const LABELS = { square: 'Square', stripe: 'Stripe', clover: 'Clover', toast: 'Toast' };

function adapter(provider) {
  const load = ADAPTERS[provider];
  if (!load) throw new ServiceError(404, 'pos_not_supported', `${LABELS[provider] || 'That payment system'} isn’t connected to FavCircles yet.`);
  const a = load();
  if (!a.isConfigured()) throw new ServiceError(503, 'pos_unavailable', `Connecting ${LABELS[provider]} isn’t available right now.`);
  return a;
}

/**
 * Systems shown as "coming soon" (Wes, 2026-12-10: Clover shows, and a tap
 * says it's coming, until Clover approves the app after its code freeze ends
 * 2027-01-03). POS_COMING_SOON lists them (default "clover"); setting it to
 * "" when Clover is live turns the button on for everyone.
 */
const COMING_SOON_NOTES = {
  clover: 'Clover is coming in January. We’ll let you know as soon as you can connect it.',
  toast: 'Toast is coming soon. We’ll let you know as soon as you can connect it.'
};
const comingSoon = (env = process.env) => new Set(String(env.POS_COMING_SOON == null ? 'clover,toast' : env.POS_COMING_SOON).split(',').map((s) => s.trim()).filter(Boolean));

/** Which systems a store can connect today, for the settings screen. */
const available = () => Object.keys(LABELS).map((key) => {
  let ready = false;
  try { ready = !!ADAPTERS[key] && ADAPTERS[key]().isConfigured(); } catch (e) { ready = false; }
  const soon = comingSoon().has(key);
  return { key, label: LABELS[key], ready: ready && !soon, comingSoon: soon, note: soon ? (COMING_SOON_NOTES[key] || `${LABELS[key]} is coming soon.`) : null };
});

module.exports = { adapter, available, comingSoon, COMING_SOON_NOTES, LABELS };
