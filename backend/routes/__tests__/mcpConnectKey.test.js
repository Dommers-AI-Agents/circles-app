// /api/mcp-connect/redeem is guarded by a shared key. A header with a
// non-ASCII character has more bytes than characters: the old check compared
// string lengths, then crypto.timingSafeEqual threw inside the async handler
// (an unhandled rejection: the process exited). Security review 2026-12-18.
jest.mock('../../middleware/firebaseAuth', () => ({ protect: (req, res, next) => next() }));
jest.mock('../../middleware/security', () => ({ perUserLimit: () => (req, res, next) => next() }));
const mockRedeem = jest.fn(async () => ({ userId: 'u1', email: 'a@x.com', venueId: 'v1' }));
jest.mock('../../services/mcpConnectCodes', () => ({ mint: jest.fn(), redeem: (...a) => mockRedeem(...a) }));

const router = require('../mcpConnectRoutes');
const KEY = 'k3y-'.repeat(8); // 32 ASCII characters
const redeem = router.stack.find((layer) => layer.route && layer.route.path === '/redeem').route.stack[0].handle;

async function call(header) {
  const res = { statusCode: 200, body: null, set() { return this; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await redeem({ get: (name) => (name.toLowerCase() === 'x-fc-mcp-key' ? header : undefined), body: { code: 'ABCD' } }, res);
  return res;
}

const old = process.env.MCP_CONNECT_KEY;
beforeEach(() => { process.env.MCP_CONNECT_KEY = KEY; mockRedeem.mockClear(); });
afterAll(() => { if (old === undefined) delete process.env.MCP_CONNECT_KEY; else process.env.MCP_CONNECT_KEY = old; });

test('the right key redeems', async () => {
  const res = await call(KEY);
  expect(res.statusCode).toBe(200);
  expect(res.body).toMatchObject({ success: true, user: { _id: 'u1', email: 'a@x.com' }, venueId: 'v1' });
});

test('a key of the same length in characters but not in bytes is refused, never thrown on', async () => {
  const sameLength = `${'é'.repeat(4)}${KEY.slice(4)}`;
  expect(sameLength.length).toBe(KEY.length);
  expect(Buffer.byteLength(sameLength)).not.toBe(Buffer.byteLength(KEY));
  const res = await call(sameLength);
  expect(res.statusCode).toBe(403);
  expect(mockRedeem).not.toHaveBeenCalled();
});

test('a wrong, short, long or missing key is refused; no key configured means off', async () => {
  for (const header of ['nope', `${KEY}x`, KEY.slice(1), '', undefined, KEY.toUpperCase()]) {
    expect((await call(header)).statusCode).toBe(403);
  }
  delete process.env.MCP_CONNECT_KEY;
  expect((await call('')).statusCode).toBe(403);
  expect((await call(KEY)).statusCode).toBe(403);
  expect(mockRedeem).not.toHaveBeenCalled();
});
