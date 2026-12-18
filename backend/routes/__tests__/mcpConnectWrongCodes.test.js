// /api/mcp-connect/redeem: 10 wrong codes in 15 minutes per VISITOR address
// (the one the connector Worker forwards), shared by every server copy. With
// no forwarded address nothing is capped: the only address then is
// Cloudflare's, and one guesser must not use up everybody's tries.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));
jest.mock('../../middleware/firebaseAuth', () => ({ protect: (req, res, next) => next() }));
jest.mock('../../middleware/security', () => ({ perUserLimit: () => (req, res, next) => next() }));
jest.mock('../../services/adminAlerts', () => ({ alertAdmin: jest.fn(async () => true) }));
const mockRedeem = jest.fn();
jest.mock('../../services/mcpConnectCodes', () => ({ mint: jest.fn(), redeem: (...a) => mockRedeem(...a) }));

const router = require('../mcpConnectRoutes');
const KEY = 'k3y-'.repeat(8);
const redeem = router.stack.find((layer) => layer.route && layer.route.path === '/redeem').route.stack[0].handle;
const GOOD = { userId: 'u1', email: 'a@x.com', venueId: null };

async function call(code, visitor) {
  const headers = { 'x-fc-mcp-key': KEY, ...(visitor ? { 'x-fc-client-ip': visitor } : {}) };
  const sent = {};
  const res = { statusCode: 200, body: null, set(k, v) { sent[k] = v; return this; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await redeem({ headers, ip: '172.70.1.1', get: (name) => headers[name.toLowerCase()], body: { code } }, res);
  return { status: res.statusCode, body: res.body, headers: sent };
}

const old = process.env.MCP_CONNECT_KEY;
beforeEach(() => {
  process.env.MCP_CONNECT_KEY = KEY;
  mockDb.collections.clear();
  mockRedeem.mockReset();
  mockRedeem.mockImplementation(async (code) => (code === 'RIGHT1' ? GOOD : null));
});
afterAll(() => { if (old === undefined) delete process.env.MCP_CONNECT_KEY; else process.env.MCP_CONNECT_KEY = old; });

test('ten wrong codes from one visitor, then 429, and the code is not even looked up', async () => {
  for (let i = 0; i < 10; i += 1) expect((await call('WRONG1', '203.0.113.9')).status).toBe(404);
  const refused = await call('RIGHT1', '203.0.113.9');
  expect(refused.status).toBe(429);
  expect(refused.body).toEqual({ success: false, message: 'Too many wrong codes. Wait a few minutes, then get a new code in the FavCircles app.' });
  expect(Number(refused.headers['Retry-After'])).toBeGreaterThan(0);
  expect(mockRedeem).toHaveBeenCalledTimes(10);
  // The address is stored hashed
  expect(JSON.stringify([...mockDb.rows('rateLimits').entries()])).not.toContain('203.0.113');
});

test("a right code from another address is never refused because of someone else's wrong ones", async () => {
  for (let i = 0; i < 12; i += 1) await call('WRONG1', '203.0.113.9');
  expect(await call('RIGHT1', '198.51.100.20')).toMatchObject({ status: 200, body: { success: true, user: { _id: 'u1' } } });
});

test('right codes do not use up tries, and do not wipe the wrong ones', async () => {
  for (let i = 0; i < 9; i += 1) await call('WRONG1', '203.0.113.9');
  for (let i = 0; i < 5; i += 1) expect((await call('RIGHT1', '203.0.113.9')).status).toBe(200);
  expect((await call('WRONG1', '203.0.113.9')).status).toBe(404); // the tenth wrong one
  expect((await call('RIGHT1', '203.0.113.9')).status).toBe(429);
});

test('no forwarded address (an older Worker): nothing is capped, as before', async () => {
  for (let i = 0; i < 25; i += 1) expect((await call('WRONG1')).status).toBe(404);
  expect((await call('RIGHT1')).status).toBe(200);
  expect((await call('RIGHT1', 'not-an-ip')).status).toBe(200);
  expect(mockDb.rows('rateLimits').size).toBe(0);
});

test('a lookup that fails on our side is not a wrong code; a counter that fails lets the code through', async () => {
  mockRedeem.mockImplementation(async () => { throw new Error('firestore down'); });
  for (let i = 0; i < 12; i += 1) expect((await call('RIGHT1', '203.0.113.9')).status).toBe(500);
  mockRedeem.mockImplementation(async () => GOOD);
  expect((await call('RIGHT1', '203.0.113.9')).status).toBe(200);
  const real = mockDb.runTransaction;
  mockDb.runTransaction = async () => { throw new Error('down'); };
  try { expect((await call('RIGHT1', '203.0.113.9')).status).toBe(200); } finally { mockDb.runTransaction = real; }
});

test('the wrong key is still refused first', async () => {
  process.env.MCP_CONNECT_KEY = 'another-key-entirely-0123456789';
  expect((await call('RIGHT1', '203.0.113.9')).status).toBe(403);
  expect(mockRedeem).not.toHaveBeenCalled();
});
