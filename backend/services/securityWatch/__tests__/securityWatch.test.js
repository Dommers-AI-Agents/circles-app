// The security watchdog (Wes, 2026-12-18)
const rules = require('../rules');
const watch = require('../index');
const { foreignPasswordRecord, unprovenStoreOwner, sharedBusinessPurchase } = require('../accountScan');
const { noteProofOnUnprovenAccount } = require('../../emailProof');

const fakeDb = () => {
  const rows = [];
  return { rows, collection: () => ({ add: async (row) => { rows.push(row); } }) };
};

beforeEach(() => watch._windows.clear());

describe('recording', () => {
  test('a row carries who and where, masks the email, and expires', () => {
    const row = watch.buildRow('login_failed', {
      req: { user: { uid: 'u1' }, ip: '1.2.3.4', originalUrl: '/api/auth/login?x=1', method: 'POST', headers: { 'user-agent': 'curl' } },
      email: 'someone@example.com', detail: { a: 'b' }
    }, Date.parse('2026-12-18T00:00:00Z'));
    expect(row).toMatchObject({ kind: 'login_failed', uid: 'u1', ip: '1.2.3.4', path: '/api/auth/login', method: 'POST', urgent: false, count: 1, detail: { a: 'b' } });
    expect(row.email).not.toContain('someone@');
    expect(row.expiresAt instanceof Date).toBe(true);
    expect(row.expiresAt.toISOString().slice(0, 10)).toBe('2027-03-18');
  });
  test('an urgent kind alerts at once; an ordinary one only records', async () => {
    const db = fakeDb(); const alertAdmin = jest.fn(async () => true);
    watch.note('login_failed', { email: 'a@b.co' }, { db, alertAdmin });
    watch.note('stale_token_email', { uid: 'gone', detail: { accountNow: 'new' } }, { db, alertAdmin });
    await new Promise((r) => setImmediate(r));
    expect(db.rows.map((r) => r.kind)).toEqual(['login_failed', 'stale_token_email']);
    expect(alertAdmin).toHaveBeenCalledTimes(1);
    expect(alertAdmin.mock.calls[0][0]).toMatchObject({ key: 'security_stale_token_email' });
    expect(alertAdmin.mock.calls[0][0].body).toContain('accountNow: new');
  });
  test('a flood writes a capped number of rows and loses no count', async () => {
    const db = fakeDb(); const now = () => 1_000_000;
    for (let i = 0; i < watch.WRITES_PER_MINUTE + 30; i += 1) watch.note('suspicious_pattern', {}, { db, now });
    watch.note('suspicious_pattern', {}, { db, now: () => 1_000_000 + 61_000 });
    await new Promise((r) => setImmediate(r));
    expect(db.rows).toHaveLength(watch.WRITES_PER_MINUTE + 1);
    expect(db.rows.reduce((sum, row) => sum + row.count, 0)).toBe(watch.WRITES_PER_MINUTE + 31);
  });
  test('an unknown kind and a broken database never throw', () => {
    expect(() => watch.note('nope')).not.toThrow();
    expect(() => watch.note('login_failed', {}, { db: { collection: () => { throw new Error('down'); } } })).not.toThrow();
  });
});

describe('rules', () => {
  const events = [
    ...Array.from({ length: 25 }, () => ({ kind: 'login_failed', ip: '9.9.9.9' })),
    { kind: 'login_failed', ip: '1.1.1.1' },
    { kind: 'hidden_item_probe', uid: 'u7', count: 15 },
    { kind: 'stale_token_email', uid: 'gone' },
    { kind: 'made_up' }
  ];
  test('summary counts per kind and source, urgent first', () => {
    const summary = rules.summarize(events);
    expect(summary.total).toBe(42);
    expect(summary.kinds[0].kind).toBe('stale_token_email');
    expect(summary.kinds.find((k) => k.kind === 'login_failed').top[0]).toEqual({ source: 'address 9.9.9.9', count: 25 });
  });
  test('a burst is one source at or over the kind\'s size', () => {
    expect(rules.bursts(rules.summarize(events))).toEqual([
      { kind: 'login_failed', source: 'address 9.9.9.9', count: 25 },
      { kind: 'hidden_item_probe', source: 'account u7', count: 15 }
    ]);
  });
  test('the report reads in plain words, and says so when quiet', () => {
    expect(rules.reportText(rules.summarize([]))).toContain('All quiet');
    const text = rules.reportText(rules.summarize(events), { findings: ['Store "X" …'] });
    expect(text).toContain('26 × A wrong password');
    expect(text).toContain('address 9.9.9.9: 25');
    expect(text).toContain('Account check:');
  });
  test('every kind has a label and a meaning', () => {
    for (const rule of Object.values(rules.KINDS)) { expect(rule.label).toBeTruthy(); expect(rule.meaning).toBeTruthy(); }
  });
});

describe('nightly account check', () => {
  const record = (extra = {}) => ({ emailVerified: false, metadata: { creationTime: '2026-11-01T00:00:00Z', lastSignInTime: '2026-11-02T00:00:00Z' }, ...extra });
  const apple = { email: 'v@example.com', createdAt: '2026-06-01T00:00:00.000Z', linkedProviders: { apple: 'sub', manual: 'fb-9' } };
  test('a password record made later, under another id, never verified', () => {
    expect(foreignPasswordRecord('doc-1', apple, record())).toContain('password record fb-9');
  });
  test('not flagged: own id, verified, made before the account, or a plain password account', () => {
    expect(foreignPasswordRecord('fb-9', apple, record())).toBeNull();
    expect(foreignPasswordRecord('doc-1', apple, record({ emailVerified: true }))).toBeNull();
    expect(foreignPasswordRecord('doc-1', apple, record({ metadata: { creationTime: '2026-01-01T00:00:00Z' } }))).toBeNull();
    expect(foreignPasswordRecord('doc-1', { ...apple, linkedProviders: { manual: 'fb-9' } }, record())).toBeNull();
    expect(foreignPasswordRecord('doc-1', apple, null)).toBeNull();
  });
  test('a store owner who never proved the email and was not approved', () => {
    const venue = { name: 'Port Coffee', ownerUserId: 'o1' };
    const unproven = { email: 'o@x.com', createdAt: '2026-12-20T00:00:00.000Z', linkedProviders: { passkey: 'c' } };
    expect(unprovenStoreOwner('v1', venue, unproven, false)).toContain('Port Coffee');
    expect(unprovenStoreOwner('v1', venue, unproven, true)).toBeNull();
    expect(unprovenStoreOwner('v1', venue, { ...unproven, linkedProviders: { apple: 's' } }, false)).toBeNull();
    expect(unprovenStoreOwner('v1', venue, { ...unproven, createdAt: '2026-01-01T00:00:00.000Z' }, false)).toBeNull();
  });
});

test('one Business purchase on two accounts is a finding; on one it is not', () => {
  expect(sharedBusinessPurchase('2000001234', ['a', 'b', 'a'])).toContain('live on 2 accounts: a, b');
  expect(sharedBusinessPurchase('2000001234', ['a', 'a'])).toBeNull();
});

describe('the open hole: proof arriving on an account nobody proved', () => {
  let spy;
  beforeAll(() => { spy = jest.spyOn(watch, 'note').mockImplementation(() => {}); });
  afterAll(() => spy.mockRestore());
  const recent = '2026-12-20T00:00:00.000Z';
  test('told for a password or passkey account; not for a proven or instant one', () => {
    expect(noteProofOnUnprovenAccount({ userId: 'u', user: { email: 'a@x.com', createdAt: recent, linkedProviders: { passkey: 'c' } }, provedBy: 'apple' })).toBe(true);
    expect(noteProofOnUnprovenAccount({ userId: 'u', user: { email: 'a@x.com', createdAt: recent, linkedProviders: { manual: 'm' } }, provedBy: 'google' })).toBe(true);
    expect(noteProofOnUnprovenAccount({ userId: 'u', user: { email: 'a@x.com', createdAt: recent, linkedProviders: { manual: 'm', apple: 's' } }, provedBy: 'apple' })).toBe(false);
    expect(noteProofOnUnprovenAccount({ userId: 'u', user: { email: 'a@x.com', createdAt: recent, emailUnverified: true, linkedProviders: { emailInstant: 'i' } }, provedBy: 'apple' })).toBe(false);
    expect(noteProofOnUnprovenAccount({ userId: 'u', user: { email: 'a@x.com', createdAt: '2026-01-01T00:00:00.000Z', linkedProviders: { manual: 'm' } }, provedBy: 'apple' })).toBe(false);
  });
});
