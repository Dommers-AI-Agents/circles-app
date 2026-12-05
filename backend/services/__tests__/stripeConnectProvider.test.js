// Stripe Connect adapter: direct, manual-capture charges on the store's own account.
const mockStripe = {
  oauth: { token: jest.fn() },
  accounts: { retrieve: jest.fn() },
  paymentIntents: { create: jest.fn(), retrieve: jest.fn(), capture: jest.fn(), cancel: jest.fn() },
  refunds: { create: jest.fn() },
  paymentMethodDomains: { list: jest.fn(async () => ({ data: [] })), create: jest.fn(async () => ({})) }
};
jest.mock('stripe', () => () => mockStripe);
process.env.STRIPE_SECRET_KEY = 'sk_test_x';
process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_x';
process.env.STRIPE_CONNECT_CLIENT_ID = 'ca_test';
const stripe = require('../payments/providers/stripeConnect');

const conn = { merchantId: 'acct_rhino' };
const amount = { total: 1447, tip: 0, currency: 'usd' };

test('connect: read_write OAuth; an account that can’t take cards yet is refused', async () => {
  const url = new URL(stripe.connectUrl({ state: 's', redirectUri: 'https://api.favcircles.com/api/pos/stripe/callback' }));
  expect(url.origin + url.pathname).toBe('https://connect.stripe.com/oauth/authorize');
  expect(url.searchParams.get('scope')).toBe('read_write');
  mockStripe.oauth.token.mockResolvedValue({ stripe_user_id: 'acct_rhino' });
  mockStripe.accounts.retrieve.mockResolvedValue({ charges_enabled: true, business_profile: { name: 'Rhino Market' } });
  expect(await stripe.finishConnect({ code: 'ac_1' })).toMatchObject({ merchantId: 'acct_rhino', merchantName: 'Rhino Market' });
  mockStripe.accounts.retrieve.mockResolvedValue({ charges_enabled: false });
  await expect(stripe.finishConnect({ code: 'ac_2' })).rejects.toMatchObject({ code: 'connect_not_ready' });
});

test('the hold is on the store’s account, for exactly the order total, then captured, cancelled or refunded there', async () => {
  mockStripe.paymentIntents.create.mockResolvedValue({ id: 'pi_1abcdef', client_secret: 'pi_1abcdef_secret' });
  const prepared = await stripe.prepare({ conn, amount, venueId: 'v1', requester: 'user:ana', attemptId: 'try1', applicationFeeCents: 50 });
  expect(prepared).toEqual({ clientSecret: 'pi_1abcdef_secret', paymentId: 'pi_1abcdef', provider: 'stripe', publishableKey: 'pk_test_x', stripeAccount: 'acct_rhino' });
  const [params, opts] = mockStripe.paymentIntents.create.mock.calls[0];
  expect(params).toMatchObject({ amount: 1447, capture_method: 'manual', application_fee_amount: 50, metadata: { kind: 'order_pos_payment', venueId: 'v1', requester: 'user:ana' } });
  expect(opts).toEqual({ stripeAccount: 'acct_rhino', idempotencyKey: 'pos-prepare-try1' });

  mockStripe.paymentIntents.retrieve.mockResolvedValue({ id: 'pi_1abcdef', status: 'requires_capture', amount: 1447, payment_method: { card: { brand: 'visa', last4: '4242', wallet: { type: 'apple_pay' } }, billing_details: { name: 'Ana' } } });
  expect(await stripe.hold({ conn, amount, client: { paymentIntentId: 'pi_1abcdef' } })).toEqual({ paymentId: 'pi_1abcdef', card: { brand: 'visa', last4: '4242', wallet: 'apple_pay', name: 'Ana' } });
  await expect(stripe.hold({ conn, amount, client: { paymentIntentId: 'not-an-intent' } })).rejects.toMatchObject({ code: 'card_required' });
  mockStripe.paymentIntents.retrieve.mockResolvedValue({ id: 'pi_1abcdef', status: 'requires_capture', amount: 999 });
  await expect(stripe.hold({ conn, amount, client: { paymentIntentId: 'pi_1abcdef' } })).rejects.toMatchObject({ code: 'amount_changed' });
  mockStripe.paymentIntents.retrieve.mockResolvedValue({ id: 'pi_1abcdef', status: 'requires_payment_method', amount: 1447 });
  await expect(stripe.hold({ conn, amount, client: { paymentIntentId: 'pi_1abcdef' } })).rejects.toMatchObject({ code: 'card_not_held' });

  await stripe.capture({ conn, paymentId: 'pi_1abcdef' });
  await stripe.release({ conn, paymentId: 'pi_1abcdef' });
  mockStripe.paymentIntents.retrieve.mockResolvedValue({ id: 'pi_1abcdef', application_fee_amount: null });
  await stripe.refund({ conn, paymentId: 'pi_1abcdef', orderRef: 'o1' });
  mockStripe.paymentIntents.retrieve.mockResolvedValue({ id: 'pi_1abcdef', application_fee_amount: 50 });
  await stripe.refund({ conn, paymentId: 'pi_1abcdef', orderRef: 'o2' });
  expect(mockStripe.paymentIntents.capture.mock.calls[0][2].stripeAccount).toBe('acct_rhino');
  expect(mockStripe.paymentIntents.cancel.mock.calls[0][2].stripeAccount).toBe('acct_rhino');
  // No FavCircles fee: a plain refund (Stripe refuses the fee flag then); with one, it goes back too
  expect(mockStripe.refunds.create.mock.calls[0]).toEqual([{ payment_intent: 'pi_1abcdef' }, { stripeAccount: 'acct_rhino', idempotencyKey: 'pos-refund-pi_1abcdef' }]);
  expect(mockStripe.refunds.create.mock.calls[1]).toEqual([{ payment_intent: 'pi_1abcdef', refund_application_fee: true }, { stripeAccount: 'acct_rhino', idempotencyKey: 'pos-refund-pi_1abcdef' }]);
  expect(stripe.clientConfig(conn)).toEqual({ provider: 'stripe', publishableKey: 'pk_test_x', stripeAccount: 'acct_rhino' });
});

test('Apple Pay domains are registered on the store’s own account', async () => {
  await stripe.registerDomains(conn, ['order.favcircles.com']);
  expect(mockStripe.paymentMethodDomains.create).toHaveBeenCalledWith({ domain_name: 'order.favcircles.com' }, { stripeAccount: 'acct_rhino' });
});
