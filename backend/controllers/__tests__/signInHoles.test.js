// The sign-in holes of the 2026-12-17 security audit, at the handlers:
// token refresh, password sign-in, and setting a first password.
const jwt = require('jsonwebtoken');
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
const mockAuth = {
  records: new Map(), // uid -> record
  deleted: [], created: [],
  async getUserByEmail(email) {
    const hit = [...this.records.values()].find((r) => r.email === email);
    if (!hit) { const e = new Error('none'); e.code = 'auth/user-not-found'; throw e; }
    return hit;
  },
  async getUser(uid) {
    const hit = this.records.get(uid);
    if (!hit) { const e = new Error('none'); e.code = 'auth/user-not-found'; throw e; }
    return hit;
  },
  async createUser(input) {
    if ([...this.records.values()].some((r) => r.email === input.email)) { const e = new Error('taken'); e.code = 'auth/email-already-exists'; throw e; }
    const record = { uid: input.uid || 'made', email: input.email, emailVerified: false, providerData: [{ providerId: 'password' }] };
    this.records.set(record.uid, record); this.created.push(record.uid);
    return record;
  },
  async deleteUser(uid) { this.records.delete(uid); this.deleted.push(uid); },
  async updateUser() {},
  async verifyIdToken() { throw new Error('not a firebase token'); }
};
jest.mock('../../config/firebase', () => ({
  admin: { firestore: { FieldPath: { documentId: () => '__name__' } } },
  getFirestore: () => mockDb,
  getAuth: () => mockAuth,
  getMessaging: () => ({}),
  getStorage: () => ({ bucket: () => ({}) }),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));
jest.mock('../../services/onboardingService', () => ({ completeUserOnboarding: jest.fn(async () => ({})) }));
jest.mock('../../services/signupMonitor', () => ({ recordSignup: jest.fn() }));
jest.mock('../../services/emailService', () => ({ sendEmail: jest.fn(async () => {}), sendWelcomeEmail: jest.fn(async () => {}) }));
jest.mock('../../services/adminAlerts', () => ({ alertAdmin: jest.fn(async () => true) }));

process.env.JWT_SECRET = 'test-secret';
process.env.JWT_EXPIRE = '1h';
process.env.FIREBASE_API_KEY = 'test-key';
const controller = require('../firebaseAuthController');

const users = () => mockDb.collection('users');
const call = async (handler, body, user) => {
  let status = 200; let payload;
  const res = { status(s) { status = s; return this; }, json(p) { payload = p; return this; } };
  await handler({ body, ip: '127.0.0.1', headers: {}, user }, res, (e) => { throw e; });
  return { status, payload };
};
const sign = (claims, options = {}) => jwt.sign(claims, 'test-secret', { expiresIn: '1h', ...options });
const record = (uid, email, extra = {}) => mockAuth.records.set(uid, { uid, email, emailVerified: false, providerData: [{ providerId: 'password' }], ...extra });

beforeEach(() => {
  mockDb.collections.clear();
  mockAuth.records.clear(); mockAuth.deleted = []; mockAuth.created = [];
  // Firebase says the password is right, every time: the question here is
  // whose password it is
  global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ idToken: 'x' }) }));
});

describe('POST /auth/refresh-token', () => {
  test('an ordinary session renews, with the account\'s own stored email', async () => {
    await users().doc('u1').set({ email: 'real@example.com' });
    const out = await call(controller.refreshToken, { refreshToken: sign({ uid: 'u1', email: 'typed@example.com' }) });
    expect(out.status).toBe(200);
    expect(jwt.decode(out.payload.token)).toMatchObject({ uid: 'u1', email: 'real@example.com' });
  });
  test('a purpose token, a connector token and an audience token are not sessions', async () => {
    await users().doc('u1').set({ email: 'a@example.com' });
    for (const claims of [{ uid: 'u1', purpose: 'swarm_import' }, { uid: 'u1', src: 'mcp' }]) {
      expect((await call(controller.refreshToken, { refreshToken: sign(claims) })).status).toBe(401);
    }
    expect((await call(controller.refreshToken, { refreshToken: sign({ uid: 'u1' }, { audience: 'favcircles-mcp' }) })).status).toBe(401);
    expect((await call(controller.refreshToken, { refreshToken: sign({ venueId: 'v1' }) })).status).toBe(401);
  });
  test('a suspended account and a voided session do not renew', async () => {
    await users().doc('ban').set({ email: 'b@example.com', banned: true });
    expect((await call(controller.refreshToken, { refreshToken: sign({ uid: 'ban' }) })).status).toBe(403);
    await users().doc('claimed').set({ email: 'c@example.com', sessionsValidAfter: Date.now() + 60_000 });
    const out = await call(controller.refreshToken, { refreshToken: sign({ uid: 'claimed' }) });
    expect(out).toMatchObject({ status: 401, payload: { code: 'session_revoked' } });
  });
  test("a deleted account's token does not become the email's next owner", async () => {
    await users().doc('new-owner').set({ email: 'v@example.com', linkedProviders: { apple: 'sub' } });
    expect((await call(controller.refreshToken, { refreshToken: sign({ uid: 'gone', email: 'v@example.com' }) })).status).toBe(401);
  });
  test('an old spelling of the same account still renews, as the account', async () => {
    await users().doc('doc-1').set({ email: 'v@example.com', linkedProviders: { manual: 'old-uid' } });
    const out = await call(controller.refreshToken, { refreshToken: sign({ uid: 'old-uid', email: 'v@example.com' }) });
    expect(out.status).toBe(200);
    expect(jwt.decode(out.payload.token).uid).toBe('doc-1');
  });
});

describe('POST /auth/login: whose password is it', () => {
  test('a password record someone else made for the address is refused', async () => {
    await users().doc('apple-user').set({ email: 'v@example.com', linkedProviders: { apple: 'sub' } });
    record('strangers-record', 'v@example.com');
    const out = await call(controller.login, { email: 'v@example.com', password: 'whatever1A' });
    expect(out.status).toBe(401);
    expect((await users().doc('apple-user').get()).data().linkedProviders.manual).toBeUndefined();
  });
  test("the account's own record signs in: same id, a linked id, or a verified address", async () => {
    await users().doc('own').set({ email: 'own@example.com' });
    record('own', 'own@example.com');
    expect((await call(controller.login, { email: 'own@example.com', password: 'p' })).status).toBe(200);

    await users().doc('linked').set({ email: 'linked@example.com', linkedProviders: { manual: 'fb-1' } });
    record('fb-1', 'linked@example.com');
    expect((await call(controller.login, { email: 'linked@example.com', password: 'p' })).status).toBe(200);

    await users().doc('verified').set({ email: 'verified@example.com', linkedProviders: { apple: 'sub' } });
    record('fb-2', 'verified@example.com', { emailVerified: true });
    expect((await call(controller.login, { email: 'verified@example.com', password: 'p' })).status).toBe(200);
  });
});

describe('POST /auth/login: wrong passwords for one email (services/wrongTryLimit)', () => {
  const LOCKED = { success: false, message: 'Too many wrong passwords. Try again in a few minutes, or reset your password.' };
  const wrong = () => { global.fetch = jest.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'INVALID_LOGIN_CREDENTIALS' } }) })); };
  const right = () => { global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ idToken: 'x' }) })); };
  const lockRows = () => [...mockDb.rows('rateLimits').values()];
  const events = (kind) => [...mockDb.rows('securityEvents').values()].filter((row) => row.kind === kind);
  const own = async (email = 'own@example.com', uid = 'own') => { await users().doc(uid).set({ email }); record(uid, email); };

  test('ten wrong ones answer as before; the eleventh from that address is refused without asking Firebase', async () => {
    await own();
    wrong();
    for (let i = 0; i < 10; i += 1) {
      expect(await call(controller.login, { email: 'own@example.com', password: `guess${i}` })).toEqual({ status: 401, payload: { success: false, message: 'Invalid credentials' } });
    }
    expect(global.fetch).toHaveBeenCalledTimes(10);
    expect(events('login_failed')).toHaveLength(10);
    expect(events('login_locked')).toHaveLength(1);
    expect(events('login_locked')[0].email).toBe('ow***@example.com');
    right(); // even the right password waits out the window
    expect(await call(controller.login, { email: 'Own@Example.com ', password: 'p' })).toEqual({ status: 429, payload: LOCKED });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(events('login_locked')).toHaveLength(1);
    // The email is nowhere in the counters (this address's, and the any-address one)
    expect(lockRows()).toHaveLength(2);
    expect(JSON.stringify([...mockDb.rows('rateLimits').entries()])).not.toContain('own@');
  });

  test("a stranger's ten guesses don't lock the real person out; forty from many addresses do", async () => {
    await own();
    const from = async (ip, password = 'guess') => {
      let status = 200;
      const res = { status(code) { status = code; return this; }, json() { return this; } };
      await controller.login({ body: { email: 'own@example.com', password }, ip, headers: {} }, res, (e) => { throw e; });
      return status;
    };
    wrong();
    for (let i = 0; i < 10; i += 1) expect(await from('9.9.9.9')).toBe(401);
    expect(await from('9.9.9.9')).toBe(429);
    right(); // the real person, at home
    expect(await from('1.1.1.1', 'p')).toBe(200);
    wrong(); // spread out: 4 addresses, 10 each
    for (const ip of ['2.2.2.1', '2.2.2.2', '2.2.2.3', '2.2.2.4']) {
      for (let i = 0; i < 10; i += 1) expect(await from(ip)).toBe(401);
    }
    right();
    expect(await from('1.1.1.1', 'p')).toBe(429);
  });

  test('another email is not locked by it, and the window passing opens it again', async () => {
    await own(); await own('other@example.com', 'other');
    wrong();
    for (let i = 0; i < 11; i += 1) await call(controller.login, { email: 'own@example.com', password: 'guess' });
    right();
    expect((await call(controller.login, { email: 'other@example.com', password: 'p' })).status).toBe(200);
    const realNow = Date.now;
    Date.now = () => realNow() + 15 * 60 * 1000;
    try {
      expect((await call(controller.login, { email: 'own@example.com', password: 'p' })).status).toBe(200);
    } finally { Date.now = realNow; }
  });

  test('the right password inside the limit clears the count', async () => {
    await own();
    wrong();
    for (let i = 0; i < 9; i += 1) await call(controller.login, { email: 'own@example.com', password: 'guess' });
    right();
    expect((await call(controller.login, { email: 'own@example.com', password: 'p' })).status).toBe(200);
    expect(lockRows()).toHaveLength(0);
    wrong();
    for (let i = 0; i < 9; i += 1) expect((await call(controller.login, { email: 'own@example.com', password: 'guess' })).status).toBe(401);
    expect(events('login_locked')).toHaveLength(0);
  });

  test('an email with no account answers the same way as one with: ten times 401, then 429', async () => {
    wrong();
    for (let i = 0; i < 10; i += 1) {
      expect(await call(controller.login, { email: 'nobody@example.com', password: 'guess' })).toEqual({ status: 401, payload: { success: false, message: 'Invalid credentials' } });
    }
    expect(await call(controller.login, { email: 'nobody@example.com', password: 'guess' })).toEqual({ status: 429, payload: LOCKED });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('Firebase being unreachable, busy or down is not a wrong password', async () => {
    await own();
    global.fetch = jest.fn(async () => { throw new Error('network'); });
    for (let i = 0; i < 12; i += 1) expect((await call(controller.login, { email: 'own@example.com', password: 'p' })).status).not.toBe(429);
    expect(lockRows()).toHaveLength(0);
    for (const status of [429, 500, 503]) {
      global.fetch = jest.fn(async () => ({ ok: false, status, json: async () => ({ error: { message: 'busy' } }) }));
      for (let i = 0; i < 12; i += 1) expect((await call(controller.login, { email: 'own@example.com', password: 'p' })).status).toBe(401);
      expect(lockRows()).toHaveLength(0);
    }
    expect(events('login_locked')).toHaveLength(0);
  });

  test('a database error on the counter lets sign-in through', async () => {
    await own();
    const real = mockDb.runTransaction;
    mockDb.runTransaction = async () => { throw new Error('firestore down'); };
    try {
      expect((await call(controller.login, { email: 'own@example.com', password: 'p' })).status).toBe(200);
      wrong();
      expect((await call(controller.login, { email: 'own@example.com', password: 'p' })).status).toBe(401);
    } finally { mockDb.runTransaction = real; }
  });
});

describe('setting a first password when a record already holds the address', () => {
  const proven = { email: 'v@example.com', linkedProviders: { apple: 'sub' }, createdAt: '2026-01-01T00:00:00.000Z' };
  test("a stranger's unverified record is replaced by the proven owner's", async () => {
    await users().doc('owner').set(proven);
    record('squatter', 'v@example.com');
    const out = await call(controller.changePassword, { newPassword: 'NewPass123' }, { uid: 'owner' });
    expect(out.status).toBe(200);
    expect(mockAuth.deleted).toEqual(['squatter']);
    expect(mockAuth.created).toEqual(['owner']);
  });
  test("the account's own linked record is never deleted without the current password", async () => {
    await users().doc('owner').set({ ...proven, linkedProviders: { apple: 'sub', manual: 'their-own' } });
    record('their-own', 'v@example.com');
    const out = await call(controller.changePassword, { newPassword: 'NewPass123' }, { uid: 'owner' });
    expect(out.status).toBe(409);
    expect(mockAuth.deleted).toEqual([]);
  });
  test('a verified record, or an owner who never proved the address, changes nothing', async () => {
    await users().doc('owner').set(proven);
    record('verified-elsewhere', 'v@example.com', { emailVerified: true });
    expect((await call(controller.changePassword, { newPassword: 'NewPass123' }, { uid: 'owner' })).status).toBe(409);
    await users().doc('instant').set({ email: 'i@example.com', emailUnverified: true });
    record('other', 'i@example.com');
    expect((await call(controller.changePassword, { newPassword: 'NewPass123' }, { uid: 'instant' })).status).toBe(409);
    expect(mockAuth.deleted).toEqual([]);
  });
});
