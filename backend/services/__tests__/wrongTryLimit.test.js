// A cap on wrong guesses, shared by every server copy (services/wrongTryLimit).
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const limit = require('../wrongTryLimit');

const RULE = limit.BUCKETS['login-wrong'];
const MIN = 60 * 1000;

describe('the rule, pure', () => {
  test('10 in 15 minutes for passwords and for connect codes', () => {
    expect(limit.BUCKETS['login-wrong']).toEqual({ max: 10, windowMs: 15 * MIN });
    expect(limit.BUCKETS['connect-code-wrong']).toEqual({ max: 10, windowMs: 15 * MIN });
  });
  test('tries count inside the window and start over after it', () => {
    expect(limit.liveCount(null, 1000, RULE)).toBe(0);
    expect(limit.liveCount({ count: 4, firstAt: 1000 }, 1000 + 14 * MIN, RULE)).toBe(4);
    expect(limit.liveCount({ count: 4, firstAt: 1000 }, 1000 + 15 * MIN, RULE)).toBe(0);
    expect(limit.liveCount({ count: 'x', firstAt: 1000 }, 2000, RULE)).toBe(0);
  });
  test('the first ten are counted, the eleventh is refused until the window passes', () => {
    let doc = null;
    for (let i = 1; i <= 10; i += 1) {
      const d = limit.decide(doc, 5000 + i, RULE, 'login-wrong');
      expect(d).toMatchObject({ allowed: true, count: i });
      doc = d.write;
    }
    expect(doc.firstAt).toBe(5001);
    expect(doc.expiresAt).toBeInstanceOf(Date);
    const refused = limit.decide(doc, 5001 + 5 * MIN, RULE, 'login-wrong');
    expect(refused).toMatchObject({ allowed: false, count: 10, write: null, retryAfterMs: 10 * MIN });
    expect(limit.decide(doc, 5001 + 15 * MIN, RULE, 'login-wrong')).toMatchObject({ allowed: true, count: 1 });
  });
  test('the key is stored hashed, never in clear', () => {
    const hash = limit.keyHash('jane@example.com', 'secret');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(limit.keyHash('jane@example.com', 'other-secret'));
    expect(limit.keyHash('jane@example.com', '')).toMatch(/^[0-9a-f]{64}$/);
    expect(limit.keyHash('2001:db8:1::/56', 'secret')).not.toContain('/');
  });
});

describe('with a database', () => {
  let db; let clock;
  const deps = () => ({ db, now: () => clock });
  beforeEach(() => { db = new FakeFirestore({ namespaced: true }); clock = 1_800_000_000_000; });
  const rows = () => db.rows(limit.COLLECTION);

  test('ten tries, then refused; the address is nowhere in the row', async () => {
    for (let i = 1; i <= 10; i += 1) expect(await limit.take('login-wrong', 'jane@example.com', deps())).toMatchObject({ allowed: true, count: i, max: 10 });
    const refused = await limit.take('login-wrong', 'jane@example.com', deps());
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterMs).toBe(15 * MIN);
    expect(rows().size).toBe(1);
    expect(JSON.stringify([...rows().entries()])).not.toContain('jane');
    // Someone else is not touched
    expect((await limit.take('login-wrong', 'joe@example.com', deps())).count).toBe(1);
    // Another bucket with the same key is its own count
    expect((await limit.take('connect-code-wrong', 'jane@example.com', deps())).count).toBe(1);
  });

  test('the window passing opens it again', async () => {
    for (let i = 0; i < 11; i += 1) await limit.take('login-wrong', 'a@x.com', deps());
    clock += 15 * MIN;
    expect(await limit.take('login-wrong', 'a@x.com', deps())).toMatchObject({ allowed: true, count: 1 });
  });

  test('clear forgets the count; giveBack takes back one try', async () => {
    for (let i = 0; i < 9; i += 1) await limit.take('login-wrong', 'a@x.com', deps());
    await limit.clear('login-wrong', 'a@x.com', deps());
    expect(rows().size).toBe(0);
    expect((await limit.take('login-wrong', 'a@x.com', deps())).count).toBe(1);

    for (let i = 0; i < 3; i += 1) await limit.take('connect-code-wrong', '203.0.113.9', deps());
    await limit.giveBack('connect-code-wrong', '203.0.113.9', deps());
    expect((await limit.take('connect-code-wrong', '203.0.113.9', deps())).count).toBe(3);
    // The last try given back leaves no row; giving back nothing is harmless
    await limit.take('connect-code-wrong', '198.51.100.1', deps());
    await limit.giveBack('connect-code-wrong', '198.51.100.1', deps());
    await limit.giveBack('connect-code-wrong', '198.51.100.1', deps());
    expect((await limit.take('connect-code-wrong', '198.51.100.1', deps())).count).toBe(1);
  });

  test('a database error or a slow database lets the person through', async () => {
    const broken = { collection: () => ({ doc: () => ({ delete: async () => { throw new Error('down'); } }) }), runTransaction: async () => { throw new Error('down'); } };
    expect(await limit.take('login-wrong', 'a@x.com', { db: broken })).toEqual({ allowed: true, count: 0, max: 10, retryAfterMs: 0 });
    await expect(limit.clear('login-wrong', 'a@x.com', { db: broken })).resolves.toBeUndefined();
    await expect(limit.giveBack('login-wrong', 'a@x.com', { db: broken })).resolves.toBeUndefined();
    const slow = { collection: () => ({ doc: () => ({}) }), runTransaction: () => new Promise(() => {}) };
    expect(await limit.take('login-wrong', 'a@x.com', { db: slow, timeoutMs: 20 })).toMatchObject({ allowed: true, count: 0 });
  });

  test('no key counts nothing; an unknown bucket is a programming error', async () => {
    expect(await limit.take('login-wrong', '', deps())).toMatchObject({ allowed: true, count: 0 });
    expect(rows().size).toBe(0);
    await expect(limit.take('nope', 'a', deps())).rejects.toThrow('unknown bucket');
  });
});
