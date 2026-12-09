// backend/config/posPaymentTerms.js — what a store owner agrees to before
// connecting Square and taking payment online through FavCircles (Wes,
// 2026-12-05: "make sure they accept any liability terms that are
// appropriate"). Shown in the app's "Take payment online" screen; the server
// records who accepted which VERSION and when (services/payments). Change
// the wording → bump VERSION, and every store is asked to agree again before
// it can connect or keep taking payment online.
//
// A plain-language draft written for FavCircles, not legal advice: have a
// lawyer review it before stores rely on it.
// 2026-12-05b: Stripe as well as Square. 2026-12-09: Clover too.
const VERSION = '2026-12-09';

const TERMS = {
  version: VERSION,
  title: 'Taking payment online through Square, Stripe or Clover',
  points: [
    'You’re the seller. Customers pay your business directly, through your own Square, Stripe or Clover account. FavCircles isn’t a party to the sale and never holds the money.',
    'Your agreement with Square, Stripe or Clover and their fees (their online card rate) apply to these payments, as they do to any other payment on your account.',
    'Refunds, chargebacks and customer disputes are yours to handle, in FavCircles’ Orders screen or your Square, Stripe or Clover Dashboard. An order you cancel after it’s charged is refunded automatically.',
    'You’re responsible for your menu prices, the sales tax rate you set, and collecting and paying the taxes on your sales.',
    'Tips customers add are paid to your account with the order.',
    'You let FavCircles create payments, refunds and orders in your Square, Stripe or Clover account for orders placed through FavCircles, and read your business name and locations to set this up.',
    'FavCircles provides these ordering tools as they are. To the extent the law allows, FavCircles isn’t liable for losses from payments, declined or disputed cards, Square, Stripe or Clover outages, or orders that aren’t fulfilled.',
    'You can stop taking payment online or disconnect at any time. FavCircles’ Terms of Service also apply.'
  ],
  termsOfServiceUrl: 'https://favcircles.com/terms.html'
};

module.exports = { VERSION, TERMS };
