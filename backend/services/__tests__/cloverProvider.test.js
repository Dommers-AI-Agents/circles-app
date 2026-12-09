// Clover: a merchant's own Clover account takes the order's payment (2026-12-09).
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));
jest.mock('../adminAlerts', () => ({ alertAdmin: async () => true }));

process.env.CLOVER_APP_ID = 'APPID123';
process.env.CLOVER_APP_SECRET = 'secret';
process.env.POS_TOKEN_KEY = Buffer.alloc(32, 9).toString('base64');
delete process.env.CLOVER_ENV;
const clover = require('../payments/providers/clover');
const connections = require('../payments/connections');

/** A fake Clover answering by method + path; records calls. */
function fakeClover(routes) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const key = `${init.method} ${u.host} ${u.pathname}`;
    calls.push({ key, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    const hit = Object.entries(routes).find(([k]) => key === k);
    const [status, json] = hit ? (typeof hit[1] === 'function' ? hit[1](init.body ? JSON.parse(init.body) : null) : hit[1]) : [404, { message: 'no route ' + key }];
    return { ok: status < 300, status, json: async () => json };
  };
  return { fetchImpl, calls };
}

const SB = { auth: 'sandbox.dev.clover.com', api: 'apisandbox.dev.clover.com', scl: 'scl-sandbox.dev.clover.com' };

test('the sign-in link is Clover’s v2 authorize page with our state', () => {
  const u = new URL(clover.connectUrl({ state: 'S1', redirectUri: 'https://api.favcircles.com/api/pos/clover/callback' }));
  expect(u.host).toBe(SB.auth);
  expect(u.pathname).toBe('/oauth/v2/authorize');
  expect(u.searchParams.get('state')).toBe('S1');
  expect(u.searchParams.get('response_type')).toBe('code');
});

test('connecting keeps the merchant from the callback, the tokens and the public card-form key', async () => {
  const { fetchImpl } = fakeClover({
    [`POST ${SB.api} /oauth/v2/token`]: [200, { access_token: 'AT1', access_token_expiration: 1893456000, refresh_token: 'RT1', refresh_token_expiration: 1924992000 }],
    [`GET ${SB.api} /v3/merchants/MERCH1`]: [200, { id: 'MERCH1', name: 'Rhino Market & Deli' }],
    [`GET ${SB.scl} /pakms/apikey`]: [200, { apiAccessKey: 'pk_public_123', active: true }]
  });
  const got = await clover.finishConnect({ code: 'c', merchantId: 'MERCH1', fetchImpl });
  expect(got).toMatchObject({ merchantId: 'MERCH1', merchantName: 'Rhino Market & Deli', accessToken: 'AT1', refreshToken: 'RT1', extra: { apiAccessKey: 'pk_public_123' } });
  expect(clover.clientConfig({ ...got, ...got.extra })).toEqual({ provider: 'clover', apiAccessKey: 'pk_public_123', merchantId: 'MERCH1', environment: 'sandbox', sdk: 'https://checkout.sandbox.dev.clover.com/sdk.js' });
  await expect(clover.finishConnect({ code: 'c', merchantId: null, fetchImpl })).rejects.toMatchObject({ code: 'connect_failed' });
});

test('a merchant without online payments turned on can’t connect yet', async () => {
  const { fetchImpl } = fakeClover({
    [`POST ${SB.api} /oauth/v2/token`]: [200, { access_token: 'AT', refresh_token: 'RT' }],
    [`GET ${SB.api} /v3/merchants/M`]: [200, { name: 'X' }],
    [`GET ${SB.scl} /pakms/apikey`]: [200, {}]
  });
  await expect(clover.finishConnect({ code: 'c', merchantId: 'M', fetchImpl })).rejects.toMatchObject({ code: 'connect_not_ready' });
});

test('a card is held (capture:false) with tax and tip broken out, then captured, released or refunded', async () => {
  const { fetchImpl, calls } = fakeClover({
    [`POST ${SB.scl} /v1/charges`]: [200, { id: 'CH1', status: 'succeeded', captured: false, source: { brand: 'VISA', last4: '4242' }, order: { id: 'ORD1' } }],
    [`POST ${SB.scl} /v1/charges/CH1/capture`]: [200, { id: 'CH1', captured: true }],
    [`POST ${SB.scl} /v1/refunds`]: [200, { id: 'RF1', status: 'succeeded' }]
  });
  const conn = { accessToken: 'AT', merchantId: 'M' };
  const held = await clover.hold({ conn, amount: { total: 1690, tax: 98, tip: 243 }, client: { sourceId: 'clv_1TSTxyz' }, orderRef: 'order-abc_123', customerIp: '1.2.3.4', attemptId: 'try1', fetchImpl });
  expect(held).toEqual({ paymentId: 'CH1', card: { brand: 'visa', last4: '4242', wallet: null, name: null }, cloverOrderId: 'ORD1' });
  expect(calls[0].body).toMatchObject({ amount: 1690, tax_amount: 98, tip_amount: 243, capture: false, currency: 'usd', source: 'clv_1TSTxyz', external_reference_id: 'orderabc123' });
  expect(calls[0].headers).toMatchObject({ Authorization: 'Bearer AT', 'idempotency-key': 'try1', 'x-forwarded-for': '1.2.3.4' });
  await clover.capture({ conn, paymentId: 'CH1', fetchImpl });
  await clover.release({ conn, paymentId: 'CH1', fetchImpl });
  await clover.refund({ conn, paymentId: 'CH1', fetchImpl });
  expect(calls.map((c) => c.key.split(' ').pop())).toEqual(['/v1/charges', '/v1/charges/CH1/capture', '/v1/refunds', '/v1/refunds']);
  await expect(clover.hold({ conn, amount: { total: 100 }, client: { sourceId: 'not-a-token' }, orderRef: 'o', fetchImpl })).rejects.toMatchObject({ code: 'card_required' });
});

test('a declined card says so plainly; other Clover errors stay vague', async () => {
  const declined = fakeClover({ [`POST ${SB.scl} /v1/charges`]: [402, { error: { type: 'card_error', code: 'card_declined', decline_code: 'insufficient_funds', message: 'Declined' } }] });
  await expect(clover.hold({ conn: { accessToken: 'AT' }, amount: { total: 100 }, client: { sourceId: 'clv_abcd' }, orderRef: 'o', fetchImpl: declined.fetchImpl }))
    .rejects.toMatchObject({ code: 'card_declined', message: 'That card didn’t go through. Try another card.' });
  const broken = fakeClover({ [`POST ${SB.scl} /v1/charges`]: [500, { message: 'internal detail' }] });
  await expect(clover.hold({ conn: { accessToken: 'AT' }, amount: { total: 100 }, client: { sourceId: 'clv_abcd' }, orderRef: 'o', fetchImpl: broken.fetchImpl }))
    .rejects.toMatchObject({ code: 'clover_error' });
});

test('where a charge stands', async () => {
  const states = [[{ captured: false, status: 'succeeded' }, 'held'], [{ captured: true }, 'charged'], [{ captured: true, amount_refunded: 1690 }, 'refunded'], [{ captured: false, amount_refunded: 1690 }, 'released']];
  for (const [charge, want] of states) {
    const { fetchImpl } = fakeClover({ [`GET ${SB.scl} /v1/charges/CH1`]: [200, charge] });
    expect(await clover.paymentState({ conn: { accessToken: 'AT' }, paymentId: 'CH1', fetchImpl })).toBe(want);
  }
});

test('Clover’s single-use refresh token: two requests at once refresh only once', async () => {
  const orderPayments = require('../payments/orderPayments');
  await connections.save('v1', { provider: 'clover', userId: 'o', merchantId: 'M', accessToken: 'OLD', refreshToken: 'RT_OLD', expiresAt: new Date(Date.now() - 60000).toISOString(), extra: { apiAccessKey: 'pk' } });
  let refreshes = 0;
  const spy = jest.spyOn(clover, 'refresh').mockImplementation(async (conn) => {
    refreshes += 1;
    expect(conn.refreshToken).toBe('RT_OLD');
    await new Promise((r) => setTimeout(r, 300));
    return { accessToken: 'NEW', refreshToken: 'RT_NEW', expiresAt: new Date(Date.now() + 30 * 60000).toISOString() };
  });
  // The second asks while the first holds the lease (the fake database doesn't
  // retry clashing transactions the way Firestore does, so they're staggered)
  const first = orderPayments.connFor('v1');
  await new Promise((r) => setTimeout(r, 50));
  const [a, b] = await Promise.all([first, orderPayments.connFor('v1')]);
  expect(refreshes).toBe(1);
  expect([a.accessToken, b.accessToken]).toEqual(['NEW', 'NEW']);
  expect((await connections.credentials('v1')).refreshToken).toBe('RT_NEW');
  spy.mockRestore();
});
