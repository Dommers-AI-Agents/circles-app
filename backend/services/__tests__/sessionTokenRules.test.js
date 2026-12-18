// Which account a token may answer as, and when a session is void
// (security audit 2026-12-17)
const { tokenMatchesAccount, sessionRevoked } = require('../sessionToken');
const { isEmailProven } = require('../emailProof');

describe('tokenMatchesAccount', () => {
  test("the account's own id, in either spelling", () => {
    expect(tokenMatchesAccount('abc', 'abc', {})).toBe(true);
    expect(tokenMatchesAccount('000454.abc.2127', 'abc', {})).toBe(true);
  });
  test('an id a sign-in provider gave the account', () => {
    expect(tokenMatchesAccount('fb-uid-1', 'doc-1', { linkedProviders: { manual: 'fb-uid-1' } })).toBe(true);
  });
  test("a deleted account's id is not the next owner of its email", () => {
    expect(tokenMatchesAccount('gone-uid', 'new-owner', { email: 'v@example.com', linkedProviders: { apple: 'apple-sub' } })).toBe(false);
    expect(tokenMatchesAccount('', 'x', {})).toBe(false);
    expect(tokenMatchesAccount(undefined, 'x', { linkedProviders: { a: null } })).toBe(false);
  });
});

describe('sessionRevoked', () => {
  const cut = 2_000_000_000_000;
  test('ordinary sessions go by when they were signed', () => {
    expect(sessionRevoked({ iat: 1_999_999_999 }, { sessionsValidAfter: cut })).toBe(true);
    expect(sessionRevoked({ iat: 2_000_000_000 }, { sessionsValidAfter: cut })).toBe(false);
    expect(sessionRevoked({ iat: 5 }, {})).toBe(false);
    // a password change alone does not sign phones out
    expect(sessionRevoked({ iat: 5 }, { connectorsValidAfter: cut })).toBe(false);
  });
  test('assistant connections go by when the person approved them', () => {
    const fresh = { src: 'mcp', iat: 2_100_000_000 };
    expect(sessionRevoked({ ...fresh, gat: 1_999_999_999 }, { connectorsValidAfter: cut })).toBe(true);
    expect(sessionRevoked({ ...fresh, gat: 2_000_000_001 }, { connectorsValidAfter: cut })).toBe(false);
    expect(sessionRevoked({ ...fresh, gat: 1_999_999_999 }, { sessionsValidAfter: cut })).toBe(true);
    // approved before we recorded the date: counts as approved when the rule
    // began (2026-12-18), so a later cut-off ends it and an older one doesn't
    expect(sessionRevoked(fresh, { connectorsValidAfter: cut })).toBe(true);
    expect(sessionRevoked(fresh, { sessionsValidAfter: Date.parse('2026-11-01T00:00:00Z') })).toBe(false);
    expect(sessionRevoked(fresh, {})).toBe(false);
  });
});

describe('isEmailProven', () => {
  const recent = '2026-12-20T00:00:00.000Z';
  test('typed at sign-up is not proof', () => {
    expect(isEmailProven({ email: 'a@x.com', createdAt: recent, linkedProviders: { manual: 'u' } })).toBe(false);
    expect(isEmailProven({ email: 'a@x.com', createdAt: recent, linkedProviders: { passkey: 'u' } })).toBe(false);
    expect(isEmailProven({ email: 'a@x.com', createdAt: '2026-01-01T00:00:00.000Z', emailUnverified: true })).toBe(false);
    expect(isEmailProven({ createdAt: '2026-01-01T00:00:00.000Z' })).toBe(false);
  });
  test('a code, a verifying provider, or an account from before the rule', () => {
    expect(isEmailProven({ email: 'a@x.com', createdAt: recent, emailProvenAt: recent })).toBe(true);
    expect(isEmailProven({ email: 'a@x.com', createdAt: recent, linkedProviders: { apple: 's' } })).toBe(true);
    expect(isEmailProven({ email: 'a@x.com', createdAt: recent, linkedProviders: { emailCode: 's' } })).toBe(true);
    expect(isEmailProven({ email: 'a@x.com', createdAt: '2026-06-01T00:00:00.000Z', linkedProviders: { manual: 'u' } })).toBe(true);
  });
});
