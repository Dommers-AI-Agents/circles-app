// backend/services/stripeEventRouter.js
// One Stripe webhook endpoint, one signing secret, two feature handlers.
// Attribution is by the event's object type and `metadata.kind`: printed
// postcard orders own payment intents carrying `metadata.orderId` (and the
// charge refunds that follow them); Fridge Mail owns pack payments
// (`metadata.kind = 'fridgemail_pack'`), invoices and subscriptions; FavCircles
// Business by card owns checkout sessions and its own invoices and subscriptions.
const postcardMailService = require('./postcardMailService');
const fridgeMailService = require('./fridgeMailService');

async function route(event) {
  const obj = (event && event.data && event.data.object) || {};
  const kind = (obj.metadata && obj.metadata.kind) || null;
  switch (obj.object) {
    case 'payment_intent':
      if (kind === fridgeMailService.PACK_KIND) return fridgeMailService.handleStripeEvent(event);
      return postcardMailService.handleStripeEvent(event);
    case 'charge':
      return postcardMailService.handleStripeEvent(event);
    case 'setup_intent':
      // A failed try at an order's $0 card check (services/orders/cardCheckService);
      // Fridge Mail's own SetupIntents carry another kind and need nothing here
      if (kind === 'order_card_check') {
        if (event.type === 'setup_intent.setup_failed') return require('./orders/cardCheckService').recordFailure(event);
        return { ignored: true };
      }
      return { ignored: true };
    case 'checkout.session':
      // FavCircles Business by card (services/businessBilling); nothing else uses Checkout
      if (kind === 'business') return require('./businessBilling').handleStripeEvent(event);
      return { ignored: true };
    case 'invoice':
    case 'subscription':
      // Business subscriptions carry metadata.kind = 'business' and their own
      // Stripe customer; everything else here is Fridge Mail's
      if (await require('./businessBilling').owns(obj)) return require('./businessBilling').handleStripeEvent(event);
      return fridgeMailService.handleStripeEvent(event);
    default:
      return { ignored: true };
  }
}

module.exports = { route };
