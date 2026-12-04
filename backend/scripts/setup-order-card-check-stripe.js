#!/usr/bin/env node
// One-time Stripe setup for "require a card to order" (services/orders/cardCheckService).
//   1. Registers the shared ordering hosts for Apple Pay / Google Pay on the
//      web (each store's own <slug>.favcircles.com registers itself when the
//      store turns the card switch on).
//   2. Subscribes the existing webhook to setup_intent.setup_failed, which
//      the card-tester guard counts (3 failures cancel a check; a burst
//      pauses checks and alerts the admin).
// DRY_RUN=true (default) only prints what it would do.
//   DRY_RUN=false node scripts/setup-order-card-check-stripe.js
require('dotenv').config();
const Stripe = require('stripe');

const DRY_RUN = process.env.DRY_RUN !== 'false';
const DOMAINS = ['order.favcircles.com', 'api.favcircles.com'];
const WEBHOOK_URL = 'https://api.favcircles.com/api/widgets/postcard/mail/stripe-webhook';
const EVENT = 'setup_intent.setup_failed';

async function main() {
  if (!process.env.STRIPE_SECRET_KEY) throw new Error('STRIPE_SECRET_KEY is not set');
  const stripe = Stripe(process.env.STRIPE_SECRET_KEY);
  console.log(DRY_RUN ? 'DRY RUN: nothing will change' : 'LIVE RUN');

  for (const domain of DOMAINS) {
    const existing = await stripe.paymentMethodDomains.list({ domain_name: domain, limit: 1 });
    const found = existing.data[0];
    if (found) {
      console.log(`domain ${domain}: already registered (apple_pay ${found.apple_pay && found.apple_pay.status}, google_pay ${found.google_pay && found.google_pay.status})`);
      continue;
    }
    if (DRY_RUN) { console.log(`domain ${domain}: would register`); continue; }
    const made = await stripe.paymentMethodDomains.create({ domain_name: domain });
    console.log(`domain ${domain}: registered (apple_pay ${made.apple_pay && made.apple_pay.status})`);
  }

  const hooks = await stripe.webhookEndpoints.list({ limit: 20 });
  const hook = hooks.data.find((h) => h.url === WEBHOOK_URL);
  if (!hook) { console.log(`webhook ${WEBHOOK_URL}: not found; add ${EVENT} in the Stripe Dashboard`); return; }
  const events = hook.enabled_events || [];
  if (events.includes('*') || events.includes(EVENT)) { console.log(`webhook: already receives ${EVENT}`); return; }
  if (DRY_RUN) { console.log(`webhook: would add ${EVENT} to ${events.join(', ')}`); return; }
  await stripe.webhookEndpoints.update(hook.id, { enabled_events: [...events, EVENT] });
  console.log(`webhook: added ${EVENT}`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
