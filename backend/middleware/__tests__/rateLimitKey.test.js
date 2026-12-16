// Limits count a signed-in person, not their Wi-Fi; a forged token buys nothing.
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'test-secret-for-limits';
const { verifiedUid, personOrAddressKey, limitFromEnv } = require('../rateLimitKey');

const token = (payload, secret = process.env.JWT_SECRET) => jwt.sign(payload, secret, { algorithm: 'HS256' });
const req = (authorization, ip = '10.0.0.1') => ({ headers: authorization ? { authorization } : {}, ip });

describe('who a limit counts', () => {
  test('a signed-in person is counted as themselves, wherever they are', () => {
    const a = personOrAddressKey(req(`Bearer ${token({ uid: 'ann' })}`, '10.0.0.1'));
    const b = personOrAddressKey(req(`Bearer ${token({ uid: 'ann' })}`, '10.9.9.9'));
    const c = personOrAddressKey(req(`Bearer ${token({ uid: 'bob' })}`, '10.0.0.1'));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  test('a token that does not check out falls back to the address', () => {
    const forged = token({ uid: 'ann' }, 'someone-elses-secret');
    expect(verifiedUid(req(`Bearer ${forged}`))).toBeNull();
    expect(personOrAddressKey(req(`Bearer ${forged}`))).toBe(personOrAddressKey(req(null)));
    expect(verifiedUid(req('Bearer not-a-token'))).toBeNull();
    // A purpose-scoped token is not a session
    expect(verifiedUid(req(`Bearer ${token({ uid: 'ann', purpose: 'swarm' })}`))).toBeNull();
  });

  test('a limit can be sized from the environment, and nonsense is ignored', () => {
    expect(limitFromEnv('X', 60, {})).toBe(60);
    expect(limitFromEnv('X', 60, { X: '5000' })).toBe(5000);
    expect(limitFromEnv('X', 60, { X: '0' })).toBe(60);
    expect(limitFromEnv('X', 60, { X: 'lots' })).toBe(60);
  });
});

describe('the message limit', () => {
  const { messageLimiter } = require('../security');
  // The limiter run on a bare request: the status it answered with (200 = let through)
  const send = async (method, uid) => {
    const r = {
      method, path: '/x', ip: '10.0.0.1', headers: { authorization: `Bearer ${token({ uid })}` },
      app: { get: () => 1 }, get: () => undefined
    };
    let status = 200;
    const res = {
      headersSent: false, setHeader() {}, getHeader() {}, append() {}, on() {},
      status(code) { status = code; return this; }, json() { return this; }, send() { return this; }
    };
    await messageLimiter(r, res, () => {});
    return status;
  };

  test('checking for messages never uses up the sending allowance', async () => {
    for (let i = 0; i < 70; i++) expect(await send('GET', 'reader')).toBe(200); // eslint-disable-line no-await-in-loop
    expect(await send('POST', 'reader')).toBe(200);
  });

  test('two people on one Wi-Fi each get their own allowance', async () => {
    for (let i = 0; i < 60; i++) expect(await send('POST', 'chatty')).toBe(200); // eslint-disable-line no-await-in-loop
    expect(await send('POST', 'chatty')).toBe(429);
    expect(await send('POST', 'quiet')).toBe(200);
  });
});
