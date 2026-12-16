#!/usr/bin/env node
// FavCircles Business by card (services/businessBilling): makes the Stripe
// product and its $49.99/month price with the lookup key the server asks for.
// Safe to run again: it does nothing when the price exists.
//   node scripts/setup-business-price.js            (the account in STRIPE_SECRET_KEY)
//   DRY_RUN=true node scripts/setup-business-price.js
require('dotenv').config({ quiet: true });
const rules = require('../services/businessBillingRules');

(async () => {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set');
  const stripe = require('stripe')(key);
  const mode = /^sk_live_/.test(key) ? 'LIVE' : 'test';
  const found = await stripe.prices.list({ lookup_keys: [rules.LOOKUP_KEY], active: true, limit: 1 });
  if (found.data.length) {
    console.log(`[${mode}] price exists: ${found.data[0].id} ($${(found.data[0].unit_amount / 100).toFixed(2)}/${found.data[0].recurring.interval})`);
    return;
  }
  if (process.env.DRY_RUN === 'true') {
    console.log(`[${mode}] would create FavCircles Business at $${(rules.PRICE_CENTS / 100).toFixed(2)}/month, lookup key ${rules.LOOKUP_KEY}`);
    return;
  }
  const product = await stripe.products.create({
    name: 'FavCircles Business',
    description: 'Everything a store needs on FavCircles: loyalty, announcements, online ordering, your own website and domain.',
    metadata: { kind: rules.KIND }
  });
  const price = await stripe.prices.create({
    product: product.id, unit_amount: rules.PRICE_CENTS, currency: 'usd',
    recurring: { interval: 'month' }, lookup_key: rules.LOOKUP_KEY, metadata: { kind: rules.KIND }
  });
  console.log(`[${mode}] created product ${product.id} and price ${price.id}`);
})().catch((e) => { console.error('Failed:', e.message); process.exit(1); });
