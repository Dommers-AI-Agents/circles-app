// The visitor's address behind the AI connector's sign-in page: believed only
// with the shared key, and then it is what the sign-in limit counts.
const KEY = 'c0nnect-'.repeat(4);
const old = process.env.MCP_CONNECT_KEY;
beforeEach(() => { process.env.MCP_CONNECT_KEY = KEY; });
afterAll(() => { if (old === undefined) delete process.env.MCP_CONNECT_KEY; else process.env.MCP_CONNECT_KEY = old; });

const { clientIp, connectorClientIp, connectorKeyOk, trustedClientIp } = require('../trustedClientIp');
const { addressKey, personOrAddressKey } = require('../rateLimitKey');

const CLOUDFLARE = '172.70.1.1';
const req = (headers = {}, extra = {}) => ({ headers, ip: CLOUDFLARE, ...extra });
const keyed = (ip, key = KEY) => req({ 'x-fc-mcp-key': key, 'x-fc-client-ip': ip });

describe('the connector says who the visitor is', () => {
  test('the right key and a real address are believed, IPv4 and IPv6', () => {
    expect(connectorClientIp(keyed('203.0.113.9'))).toBe('203.0.113.9');
    expect(clientIp(keyed(' 203.0.113.9 '))).toBe('203.0.113.9');
    expect(clientIp(keyed('2001:db8::1'))).toBe('2001:db8::1');
  });

  test('a wrong, missing or non-ASCII key means the header is ignored, never an error', () => {
    for (const key of ['nope', `${KEY}x`, KEY.slice(1), '', `${'é'.repeat(4)}${KEY.slice(4)}`]) {
      const r = keyed('203.0.113.9', key);
      expect(clientIp(r)).toBe(CLOUDFLARE);
      expect(r.connectorClientIp).toBeNull();
    }
    expect(clientIp(req({ 'x-fc-client-ip': '203.0.113.9' }))).toBe(CLOUDFLARE);
    expect(clientIp(req({ 'x-fc-mcp-key': [KEY, KEY], 'x-fc-client-ip': '203.0.113.9' }))).toBe(CLOUDFLARE);
  });

  test('no key configured: nobody can name an address', () => {
    delete process.env.MCP_CONNECT_KEY;
    expect(clientIp(keyed('203.0.113.9'))).toBe(CLOUDFLARE);
    expect(clientIp(keyed('203.0.113.9', ''))).toBe(CLOUDFLARE);
    expect(connectorKeyOk(KEY)).toBe(false);
    expect(connectorKeyOk('')).toBe(false);
  });

  test('a value that is not an address is ignored', () => {
    for (const ip of ['', 'not-an-ip', '203.0.113.9, 10.0.0.1', '999.1.1.1', '203.0.113.9/24']) {
      expect(clientIp(keyed(ip))).toBe(CLOUDFLARE);
    }
  });

  test('one accessor: connector, then the sites Worker, then the connection', () => {
    expect(clientIp(req({}, { siteClientIp: '198.51.100.7' }))).toBe('198.51.100.7');
    expect(clientIp({ ...keyed('203.0.113.9'), siteClientIp: '198.51.100.7' })).toBe('203.0.113.9');
    expect(clientIp(req())).toBe(CLOUDFLARE);
    expect(clientIp({})).toBe('');
    expect(clientIp(null)).toBe('');
  });

  test('worked out once per request, and usable as middleware', () => {
    const r = keyed('203.0.113.9');
    const next = jest.fn();
    trustedClientIp(r, {}, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(r.connectorClientIp).toBe('203.0.113.9');
    r.headers['x-fc-client-ip'] = '10.0.0.1';
    expect(clientIp(r)).toBe('203.0.113.9');
  });
});

describe('what the sign-in limit counts', () => {
  test('two connector visitors are two addresses; without the key they are Cloudflare', () => {
    expect(addressKey(keyed('203.0.113.9'))).toBe('ip:203.0.113.9');
    expect(addressKey(keyed('203.0.113.10'))).toBe('ip:203.0.113.10');
    expect(addressKey(keyed('203.0.113.9', 'wrong'))).toBe(`ip:${CLOUDFLARE}`);
    expect(addressKey(req())).toBe(`ip:${CLOUDFLARE}`);
    expect(personOrAddressKey(keyed('203.0.113.9'))).toBe('ip:203.0.113.9');
  });

  test('the real limiter: a guesser behind the connector uses up only their own allowance', async () => {
    const { authLimiter } = require('../security');
    const hit = async (r) => {
      const res = { statusCode: 200, setHeader() {}, getHeader() {}, set() { return this; }, status(c) { this.statusCode = c; return this; }, json() { return this; }, send() { return this; }, on() {} };
      await new Promise((resolve) => { res.json = () => { resolve(); return res; }; authLimiter(r, res, resolve); });
      return res.statusCode;
    };
    const one = () => ({ ...keyed('203.0.113.50'), method: 'POST', path: '/login', originalUrl: '/x/login', app: { get: () => 1 } });
    const two = () => ({ ...keyed('203.0.113.51'), method: 'POST', path: '/login', originalUrl: '/x/login', app: { get: () => 1 } });
    let last = 200;
    for (let i = 0; i < 301; i += 1) last = await hit(one());
    expect(last).toBe(429);
    expect(await hit(two())).toBe(200);
  });
});
