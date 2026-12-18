// A Sandbox purchase that unlocks a paid feature is recorded, never blocked.
const { grantsOrExtends, noteSandboxEntitlement } = require('../sandboxEntitlementWatch');
const rules = require('../securityWatch/rules');

const later = '2027-02-01T00:00:00.000Z';
const sooner = '2027-01-01T00:00:00.000Z';

describe('grant or extension', () => {
  test('switching on, a new purchase, or a later expiry', () => {
    expect(grantsOrExtends({ status: 'active', expiry: later, transactionId: 't1' }, {})).toBe(true);
    expect(grantsOrExtends({ status: 'trial', expiry: later, transactionId: 't1' }, { status: 'expired', expiry: sooner, transactionId: 't1' })).toBe(true);
    expect(grantsOrExtends({ status: 'active', expiry: later, transactionId: 't2' }, { status: 'active', expiry: later, transactionId: 't1' })).toBe(true);
    expect(grantsOrExtends({ status: 'active', expiry: later, transactionId: 't1' }, { status: 'active', expiry: sooner, transactionId: 't1' })).toBe(true);
  });
  test('a routine re-check, a lapse, or nothing written is neither', () => {
    expect(grantsOrExtends({ status: 'active', expiry: later, transactionId: 't1' }, { status: 'active', expiry: later, transactionId: 't1' })).toBe(false);
    expect(grantsOrExtends({ status: 'expired', expiry: later, transactionId: 't2' }, { status: 'active', expiry: sooner, transactionId: 't1' })).toBe(false);
    expect(grantsOrExtends({ status: undefined, expiry: undefined, transactionId: 't1' }, {})).toBe(false);
  });
});

describe('the note', () => {
  const base = { userId: 'u1', user: { email: 'someone@example.com' }, family: 'premium', productId: 'p.monthly', environment: 'Sandbox',
    after: { status: 'active', expiry: later, transactionId: 't1' }, before: {} };
  const run = (over = {}) => { const note = jest.fn(); return { noted: noteSandboxEntitlement({ ...base, ...over }, { note }), note }; };

  test('a sandbox grant on a real account: account, product, family', () => {
    const { noted, note } = run();
    expect(noted).toBe(true);
    expect(note).toHaveBeenCalledWith('sandbox_entitlement', expect.objectContaining({
      uid: 'u1', email: 'someone@example.com',
      detail: expect.objectContaining({ family: 'premium', product: 'p.monthly', via: 'receipt', status: 'active', expires: later, hiddenTestAccount: 'no' })
    }));
  });
  test('production purchases, hidden test accounts and routine re-checks are not noted', () => {
    expect(run({ environment: 'Production' }).noted).toBe(false);
    expect(run({ user: { email: 'tester1.6@favcircles.com' } }).noted).toBe(false);
    expect(run({ user: { email: 'x@example.com', isTestAccount: true } }).noted).toBe(false);
    expect(run({ before: { status: 'active', expiry: later, transactionId: 't1' } }).noted).toBe(false);
  });
  test('a webhook notes switching on, not each renewal', () => {
    const renewal = { via: 'webhook', grantOnly: true, after: { status: 'active', expiry: later }, before: { status: 'active', expiry: sooner } };
    expect(run(renewal).noted).toBe(false);
    expect(run({ ...renewal, before: { status: 'expired', expiry: sooner } }).noted).toBe(true);
  });
  test('never throws', () => {
    expect(noteSandboxEntitlement(base, { note: () => { throw new Error('x'); } })).toBe(false);
    expect(noteSandboxEntitlement(undefined)).toBe(false);
  });
});

describe('the kinds', () => {
  test('login_locked: not urgent, a burst at 3', () => {
    expect(rules.KINDS.login_locked).toMatchObject({ burst: 3 });
    expect(rules.KINDS.login_locked.urgent).toBeUndefined();
    const hour = Array.from({ length: 3 }, () => ({ kind: 'login_locked', email: 'ja***@x.com' }));
    expect(rules.bursts(rules.summarize(hour))).toEqual([{ kind: 'login_locked', source: 'email ja***@x.com', count: 3 }]);
  });
  test('sandbox_entitlement: not urgent, no burst, plain words', () => {
    const kind = rules.KINDS.sandbox_entitlement;
    expect(kind.urgent).toBeUndefined();
    expect(kind.burst).toBeUndefined();
    expect(kind.label).toBe('A test-store (sandbox) purchase unlocked a paid feature on a real account');
    expect(kind.meaning).toContain('App Review and TestFlight');
    const many = Array.from({ length: 50 }, () => ({ kind: 'sandbox_entitlement', uid: 'u1' }));
    expect(rules.bursts(rules.summarize(many))).toEqual([]);
  });
});
