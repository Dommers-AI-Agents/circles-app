// Connecting a store's own payment system, and the Square adapter (2026-12-05).
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));
const mockAlerts = [];
jest.mock('../adminAlerts', () => ({ alertAdmin: async (a) => { mockAlerts.push(a); return true; } }));
const mockEmails = [];
jest.mock('../emailService', () => ({ sendEmail: async (m) => { mockEmails.push(m); return {}; } }));

process.env.POS_TOKEN_KEY = Buffer.alloc(32, 3).toString('base64');
process.env.SQUARE_APP_ID = 'sandbox-sq0idb-app';
process.env.SQUARE_APP_SECRET = 'sandbox-sq0csb-secret';
delete process.env.SQUARE_ENV;

const square = require('../payments/providers/square');
const pos = require('../payments/posConnectService');
const connections = require('../payments/connections');

/** A fake Square: answers by path, records every call. */
function fakeSquare(routes) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const path = url.replace(/^https:\/\/connect\.squareup(sandbox)?\.com/, '');
    calls.push({ path, method: init.method, auth: init.headers.Authorization || null, body: init.body ? JSON.parse(init.body) : null });
    const hit = routes[`${init.method} ${path}`];
    const [status, json] = typeof hit === 'function' ? hit(JSON.parse(init.body || '{}')) : (hit || [404, { errors: [{ code: 'NOT_FOUND', detail: path }] }]);
    return { ok: status < 300, status, json: async () => json };
  };
  return { fetchImpl, calls };
}

beforeEach(() => { mockDb.rows('venuePaymentConnections').clear(); delete process.env.POS_PAYMENTS; });

describe('who may connect', () => {
  test('test period: super-users only; on: the primary owner too; off: nobody; managers never', () => {
    expect(pos.mayConnect({ isPrimaryOwner: true, mode: 'test' })).toBe(false);
    expect(pos.mayConnect({ isSuperUser: true, mode: 'test' })).toBe(true);
    expect(pos.mayConnect({ isPrimaryOwner: true, mode: 'on' })).toBe(true);
    expect(pos.mayConnect({ mode: 'on' })).toBe(false);
    expect(pos.mayConnect({ isSuperUser: true, mode: 'off' })).toBe(false);
  });

  test('connecting needs the current terms agreed; the agreement is recorded on the store', async () => {
    const { VERSION } = require('../../config/posPaymentTerms');
    await mockDb.collection('stickerVenues').doc('v1').set({ name: 'Rhino' });
    await expect(pos.startConnect({ venueId: 'v1' }, 'square', { userId: 'wes', isSuperUser: true })).rejects.toMatchObject({ code: 'terms_required' });
    await expect(pos.startConnect({ venueId: 'v1' }, 'square', { userId: 'wes', isSuperUser: true, acceptTerms: 'old-version' })).rejects.toMatchObject({ code: 'terms_required' });
    await pos.startConnect({ venueId: 'v1' }, 'square', { userId: 'wes', isSuperUser: true, acceptTerms: VERSION });
    const v = (await mockDb.collection('stickerVenues').doc('v1').get()).data();
    expect(v.paymentTermsAcceptance).toMatchObject({ version: VERSION, userId: 'wes', provider: 'square', acceptedAt: expect.any(String) });
    expect(pos.termsAccepted(v)).toBe(true);
    expect(pos.termsAccepted({ paymentTermsAcceptance: { version: 'older' } })).toBe(false);
  });

  test('the sign-in link names the store and person, and only comes back for the same provider', async () => {
    const accepted = { venueId: 'v1', paymentTermsAcceptance: { version: require('../../config/posPaymentTerms').VERSION } };
    const { url } = await pos.startConnect(accepted, 'square', { userId: 'wes', isSuperUser: true });
    expect(url).toMatch(/^https:\/\/connect\.squareupsandbox\.com\/oauth2\/authorize\?/);
    const q = new URL(url).searchParams;
    expect(q.get('session')).toBe('false');
    expect(q.get('scope').split(' ')).toEqual(expect.arrayContaining(['PAYMENTS_WRITE', 'ORDERS_WRITE', 'ITEMS_READ', 'MERCHANT_PROFILE_READ']));
    expect(connections.readState(q.get('state'), 'square')).toMatchObject({ venueId: 'v1', userId: 'wes', jti: expect.any(String) });
    expect(() => connections.readState(q.get('state'), 'stripe')).toThrow(expect.objectContaining({ code: 'connect_expired' }));
    await expect(pos.startConnect(accepted, 'square', { userId: 'owner', isPrimaryOwner: true })).rejects.toMatchObject({ code: 'pos_connect_not_allowed' });
    await expect(pos.startConnect(accepted, 'toast', { userId: 'wes', isSuperUser: true })).rejects.toMatchObject({ code: 'pos_not_supported' });
    // (a super-user gets past "coming soon" to the real answer: no Toast connection exists yet)
    await expect(pos.startConnect(accepted, 'clover', { userId: 'wes', isSuperUser: true })).rejects.toMatchObject({ code: 'pos_unavailable' });
  });
});

describe('Square', () => {
  const routes = {
    'POST /oauth2/token': (b) => (b.grant_type === 'authorization_code'
      ? [200, { access_token: 'EAAA-access', refresh_token: 'EQAA-refresh', expires_at: '2027-01-04T00:00:00Z', merchant_id: 'MLRHINO' }]
      : [200, { access_token: 'EAAA-new', expires_at: '2027-02-04T00:00:00Z' }]),
    'GET /v2/merchants/MLRHINO': [200, { merchant: { business_name: 'Rhino Market & Deli' } }],
    'GET /v2/locations': [200, { locations: [
      { id: 'LCLOSED', status: 'INACTIVE', capabilities: ['CREDIT_CARD_PROCESSING'] },
      { id: 'LSOUTHEND', name: 'South End', status: 'ACTIVE', capabilities: ['CREDIT_CARD_PROCESSING'] }
    ] }]
  };

  test('connecting saves the seller and its card-taking location; the tokens are sealed, never shown', async () => {
    const { fetchImpl } = fakeSquare(routes);
    const got = await square.finishConnect({ code: 'sandbox-code', redirectUri: 'https://api.favcircles.com/api/pos/square/callback', fetchImpl });
    expect(got).toMatchObject({ merchantId: 'MLRHINO', merchantName: 'Rhino Market & Deli', locationId: 'LSOUTHEND', locationName: 'South End' });
    await connections.save('v1', { provider: 'square', userId: 'wes', ...got });
    const stored = (await mockDb.collection('venuePaymentConnections').doc('v1').get()).data();
    expect(JSON.stringify(stored)).not.toContain('EAAA-access');
    expect(connections.publicView(stored)).toEqual({ provider: 'square', status: 'connected', merchantName: 'Rhino Market & Deli', locationId: 'LSOUTHEND', locationName: 'South End', connectedAt: expect.any(String), lastError: null });
    expect((await connections.credentials('v1')).accessToken).toBe('EAAA-access');
    await connections.disconnect('v1', { userId: 'wes' });
    await expect(connections.credentials('v1')).rejects.toMatchObject({ code: 'pos_not_connected' });
  });

  test('a token under a week from expiring is refreshed; the refresh token stays', async () => {
    expect(square.needsRefresh({ expiresAt: '2026-12-08T00:00:00Z' }, Date.parse('2026-12-05T00:00:00Z'))).toBe(true);
    expect(square.needsRefresh({ expiresAt: '2027-01-04T00:00:00Z' }, Date.parse('2026-12-05T00:00:00Z'))).toBe(false);
    const { fetchImpl } = fakeSquare(routes);
    expect(await square.refresh({ refreshToken: 'EQAA-refresh' }, { fetchImpl })).toEqual({ accessToken: 'EAAA-new', refreshToken: 'EQAA-refresh', expiresAt: '2027-02-04T00:00:00Z' });
  });

  test('a card is held (not charged) on the seller’s account, the tip apart, then completed or cancelled', async () => {
    const { fetchImpl, calls } = fakeSquare({
      'POST /v2/payments': [200, { payment: { id: 'PAY1', status: 'APPROVED', card_details: { card: { card_brand: 'VISA', last_4: '4242', cardholder_name: 'Ana Diaz' } } } }],
      'POST /v2/payments/PAY1/complete': [200, { payment: { id: 'PAY1', status: 'COMPLETED' } }],
      'POST /v2/payments/PAY1/cancel': [200, { payment: { id: 'PAY1', status: 'CANCELED' } }]
    });
    const conn = { accessToken: 'EAAA-access', locationId: 'LSOUTHEND' };
    const held = await square.hold({ conn, amount: { total: 1622, tip: 175 }, client: { sourceId: 'cnon:card-nonce-ok' }, orderRef: 'ord123', attemptId: 'try1', customerName: 'Ana', fetchImpl });
    expect(held).toEqual({ paymentId: 'PAY1', card: { brand: 'visa', last4: '4242', wallet: null, name: 'Ana Diaz' }, amount: { total: 1622, tip: 175 }, squareOrderId: null });
    expect(calls[0].auth).toBe('Bearer EAAA-access');
    expect(calls[0].body).toMatchObject({ source_id: 'cnon:card-nonce-ok', autocomplete: false, location_id: 'LSOUTHEND', amount_money: { amount: 1447, currency: 'USD' }, tip_money: { amount: 175, currency: 'USD' }, idempotency_key: 'fc-try1' });
    await square.capture({ conn, paymentId: 'PAY1', fetchImpl });
    await square.release({ conn, paymentId: 'PAY1', fetchImpl });
    expect(calls.map((c) => c.path)).toEqual(['/v2/payments', '/v2/payments/PAY1/complete', '/v2/payments/PAY1/cancel']);
  });

  test('a declined card says so plainly', async () => {
    const { fetchImpl } = fakeSquare({ 'POST /v2/payments': [402, { errors: [{ category: 'PAYMENT_METHOD_ERROR', code: 'CARD_DECLINED', detail: 'Card declined.' }] }] });
    await expect(square.hold({ conn: { accessToken: 't', locationId: 'L' }, amount: { total: 1000 }, client: { sourceId: 'cnon:card-nonce-declined' }, orderRef: 'o', fetchImpl }))
      .rejects.toMatchObject({ code: 'card_declined', message: 'That card didn’t go through. Try another card.' });
  });

  test('a seller with no location that takes cards can’t connect', () => {
    expect(square.pickLocation([{ id: 'L', status: 'ACTIVE', capabilities: [] }])).toBeNull();
  });
});

describe('coming soon', () => {
  test('Clover shows as coming soon; a store owner tapping it is told, a super-user can still test it', async () => {
    const providers = require('../payments/providers');
    const clover = providers.available().find((p) => p.key === 'clover');
    expect(clover).toMatchObject({ comingSoon: true, ready: false, note: expect.stringContaining('January') });
    expect(providers.available().find((p) => p.key === 'toast')).toMatchObject({ comingSoon: true, ready: false, note: expect.stringContaining('Toast is coming soon') });
    process.env.POS_PAYMENTS = 'on';
    const accepted = { venueId: 'v1', paymentTermsAcceptance: { version: require('../../config/posPaymentTerms').VERSION } };
    await expect(pos.startConnect(accepted, 'clover', { userId: 'owner', isPrimaryOwner: true })).rejects.toMatchObject({ code: 'coming_soon' });
    await expect(pos.startConnect(accepted, 'toast', { userId: 'owner', isPrimaryOwner: true })).rejects.toMatchObject({ code: 'coming_soon' });
    process.env.POS_COMING_SOON = '';
    expect(providers.available().find((p) => p.key === 'clover').comingSoon).toBe(false);
    delete process.env.POS_COMING_SOON;
    delete process.env.POS_PAYMENTS;
  });
});

describe('the callback', () => {
  let n = 0;
    const stateFor = (userId) => {
      const jti = `jti-${userId}-${(n += 1)}`;
      mockDb.collection(connections.STATES).doc(jti).set({ venueId: 'v1', userId, provider: 'square', used: false });
      return connections.signState({ venueId: 'v1', userId, provider: 'square', jti });
    };
  test('connects only if the person may still connect that store; a forwarded link is refused', async () => {
    await mockDb.collection('stickerVenues').doc('v1').set({ name: 'Rhino', ownerUserId: 'owner' });
    await mockDb.collection('users').doc('wes').set({ isSuperUser: true });
    await mockDb.collection('users').doc('mgr').set({});
    const sq = require('../payments/providers/square');
    const spy = jest.spyOn(sq, 'finishConnect').mockResolvedValue({ merchantId: 'M1', merchantName: 'Rhino', locationId: 'L1', accessToken: 'tok', refreshToken: 'ref' });
    await expect(pos.finishConnect('square', { code: 'c', state: stateFor('mgr') })).rejects.toMatchObject({ code: 'pos_connect_not_allowed' });
    expect(spy).not.toHaveBeenCalled();
    await expect(pos.finishConnect('square', { code: null, state: stateFor('wes'), error: 'access_denied' })).rejects.toMatchObject({ code: 'connect_cancelled' });
    const done = await pos.finishConnect('square', { code: 'c', state: stateFor('wes') });
    expect(done).toMatchObject({ venueId: 'v1', connection: { provider: 'square', merchantName: 'Rhino', status: 'connected' } });
    // Wes is told a store connected, and the store's owner gets an email
    await new Promise((r) => setTimeout(r, 30));
    expect(mockAlerts.map((a) => a.title)).toContain('Rhino connected Square');
    spy.mockRestore();
  });

  test('each sign-in link works once; a forwarded or replayed link is refused', async () => {
    await mockDb.collection('stickerVenues').doc('v1').set({ name: 'Rhino', ownerUserId: 'owner' });
    await mockDb.collection('users').doc('wes').set({ isSuperUser: true });
    const sq = require('../payments/providers/square');
    const spy = jest.spyOn(sq, 'finishConnect').mockResolvedValue({ merchantId: 'M1', merchantName: 'Rhino', locationId: 'L1', accessToken: 'tok', refreshToken: 'ref' });
    await mockDb.collection(connections.STATES).doc('once').set({ venueId: 'v1', userId: 'wes', provider: 'square', used: false });
    const state = connections.signState({ venueId: 'v1', userId: 'wes', provider: 'square', jti: 'once' });
    await pos.finishConnect('square', { code: 'c', state });
    await expect(pos.finishConnect('square', { code: 'c2', state })).rejects.toMatchObject({ code: 'connect_expired' });
    // A link that was never issued (made up) is refused too
    await expect(pos.finishConnect('square', { code: 'c3', state: connections.signState({ venueId: 'v1', userId: 'wes', provider: 'square', jti: 'never' }) })).rejects.toMatchObject({ code: 'connect_expired' });
    spy.mockRestore();
  });

  test('the store’s owner is emailed when a payment account is connected', async () => {
    mockEmails.length = 0;
    await mockDb.collection('stickerVenues').doc('v1').set({ name: 'Rhino', ownerUserId: 'owner' });
    await mockDb.collection('users').doc('owner').set({ email: 'owner@rhino.example', displayName: 'Ana' });
    await mockDb.collection('users').doc('wes').set({ isSuperUser: true, displayName: 'Wes' });
    const sq = require('../payments/providers/square');
    const spy = jest.spyOn(sq, 'finishConnect').mockResolvedValue({ merchantId: 'M1', merchantName: 'Rhino Square', locationId: 'L1', accessToken: 'tok', refreshToken: 'ref' });
    await pos.finishConnect('square', { code: 'c', state: stateFor('wes') });
    await new Promise((r) => setTimeout(r, 30));
    const mail = mockEmails.find((m) => m.to === 'owner@rhino.example');
    expect(mail.subject).toBe('Rhino is connected to Square on FavCircles');
    expect(mail.text).toContain('by Wes');
    expect(mail.text).toContain('disconnect it');
    spy.mockRestore();
  });

  test('an email nobody has proven can’t connect, at the start or in the callback', async () => {
    const accepted = { venueId: 'v1', paymentTermsAcceptance: { version: require('../../config/posPaymentTerms').VERSION } };
    await expect(pos.startConnect(accepted, 'square', { userId: 'x', isSuperUser: true, emailUnverified: true })).rejects.toMatchObject({ code: 'email_unverified' });
    await mockDb.collection('stickerVenues').doc('v1').set({ name: 'Rhino', ownerUserId: 'grabber' });
    await mockDb.collection('users').doc('grabber').set({ emailUnverified: true });
    process.env.POS_PAYMENTS = 'on';
    await expect(pos.finishConnect('square', { code: 'c', state: stateFor('grabber') })).rejects.toMatchObject({ code: 'email_unverified' });
    delete process.env.POS_PAYMENTS;
  });

  test('disconnecting one store never revokes an account another connected store still uses', async () => {
    const sq = require('../payments/providers/square');
    const rev = jest.spyOn(sq, 'revoke').mockResolvedValue();
    await connections.save('v1', { provider: 'square', userId: 'o', merchantId: 'CHAIN', accessToken: 't1', refreshToken: 'r', expiresAt: '2099-01-01T00:00:00Z' });
    await connections.save('v2', { provider: 'square', userId: 'o', merchantId: 'CHAIN', accessToken: 't2', refreshToken: 'r', expiresAt: '2099-01-01T00:00:00Z' });
    await pos.disconnect({ venueId: 'v1' }, { userId: 'o', isPrimaryOwner: true });
    expect(rev).not.toHaveBeenCalled();
    await pos.disconnect({ venueId: 'v2' }, { userId: 'o', isPrimaryOwner: true });
    expect(rev).toHaveBeenCalledTimes(1);
    rev.mockRestore();
  });

  test('a different account can’t replace one that has open paid orders', async () => {
    await mockDb.collection('stickerVenues').doc('v1').set({ name: 'Rhino', ownerUserId: 'owner' });
    await mockDb.collection('users').doc('wes').set({ isSuperUser: true });
    await connections.save('v1', { provider: 'square', userId: 'wes', merchantId: 'OLD', accessToken: 't', refreshToken: 'r', expiresAt: '2099-01-01T00:00:00Z' });
    await mockDb.collection('orders').doc('o1').set({ venueId: 'v1', status: 'accepted', payment: { status: 'charged', paymentId: 'P1' } });
    const sq = require('../payments/providers/square');
    const spy = jest.spyOn(sq, 'finishConnect').mockResolvedValue({ merchantId: 'NEW', merchantName: 'Other', locationId: 'L9', accessToken: 'tok2', refreshToken: 'ref2' });
    const rev = jest.spyOn(sq, 'revoke').mockResolvedValue();
    await expect(pos.finishConnect('square', { code: 'c', state: stateFor('wes') })).rejects.toMatchObject({ code: 'pos_has_open_payments' });
    expect((await connections.get('v1')).merchantId).toBe('OLD');
    expect(rev).toHaveBeenCalled();
    mockDb.rows('orders').clear();
    spy.mockRestore(); rev.mockRestore();
    spy.mockRestore();
  });
});
