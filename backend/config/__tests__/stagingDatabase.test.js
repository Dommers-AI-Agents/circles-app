// REQUIRE_REAL_DATABASE: a staging copy refuses to start on the mock
// database. Unset, the quiet fallback to the mock is unchanged.
const mockInit = jest.fn();
jest.mock('firebase-admin', () => ({
  apps: [],
  initializeApp: (...args) => mockInit(...args),
  credential: { cert: (x) => x },
  firestore: Object.assign(() => ({ real: true }), { FieldValue: {}, GeoPoint: class {} }),
  storage: () => ({}), auth: () => ({}), messaging: () => ({ real: true })
}));

const KEYS = ['REQUIRE_REAL_DATABASE', 'NODE_ENV', 'FIREBASE_SERVICE_ACCOUNT_KEY', 'FIREBASE_PROJECT_ID', 'PUSH_DISABLED'];
const saved = {};
beforeAll(() => {
  KEYS.forEach((k) => { saved[k] = process.env[k]; });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => {
  KEYS.forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
  delete global.mockFirebase;
  jest.restoreAllMocks();
});
beforeEach(() => {
  KEYS.forEach((k) => delete process.env[k]);
  delete global.mockFirebase;
  mockInit.mockReset();
});

const fresh = () => {
  let firebase;
  jest.isolateModules(() => { firebase = require('../firebase'); });
  return firebase;
};

test('unset: a failed start falls back to the mock database, as before', () => {
  process.env.NODE_ENV = 'production';
  mockInit.mockImplementation(() => { throw new Error('no credentials'); });
  const firebase = fresh();
  expect(firebase.initializeFirebase()).toBe(true);
  expect(firebase.usingMockDatabase()).toBe(true);
});

test('on: a failed start throws instead of using the mock', () => {
  process.env.NODE_ENV = 'production';
  process.env.REQUIRE_REAL_DATABASE = '1';
  mockInit.mockImplementation(() => { throw new Error('no credentials'); });
  const firebase = fresh();
  expect(() => firebase.initializeFirebase()).toThrow(/REQUIRE_REAL_DATABASE/);
  expect(firebase.usingMockDatabase()).toBe(false);
});

test('on: a bad service-account value throws too', () => {
  process.env.REQUIRE_REAL_DATABASE = '1';
  process.env.FIREBASE_SERVICE_ACCOUNT_KEY = '{not json';
  expect(() => fresh().initializeFirebase()).toThrow(/REQUIRE_REAL_DATABASE/);
});

test('on: a start that works is left alone', () => {
  process.env.NODE_ENV = 'production';
  process.env.REQUIRE_REAL_DATABASE = '1';
  process.env.FIREBASE_PROJECT_ID = 'some-staging-project';
  const firebase = fresh();
  expect(firebase.initializeFirebase()).toBe(true);
  expect(firebase.usingMockDatabase()).toBe(false);
  expect(mockInit).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'some-staging-project' }));
  expect(firebase.getFirestore()).toEqual({ real: true });
});

test('PUSH_DISABLED unset: the real messaging client is handed out', () => {
  expect(fresh().getMessaging()).toEqual({ real: true });
});
