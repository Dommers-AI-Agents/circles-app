// GET /readiness: one real database read decides the answer.
const readiness = require('../readiness');

const firebaseWith = ({ mock = false, get }) => {
  const reads = { count: 0 };
  return {
    reads,
    usingMockDatabase: () => mock,
    getFirestore: () => ({ collection: () => ({ doc: () => ({ get: () => { reads.count += 1; return get(); } }) }) })
  };
};
const respond = () => {
  const res = { headers: {} };
  res.set = (k, v) => { res.headers[k] = v; return res; };
  res.status = (code) => { res.code = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
};

beforeEach(() => {
  readiness._resetForTests();
  delete process.env.LOAD_TEST_TARGET;
});

test('ready when the database answers, and the read is real', async () => {
  const firebase = firebaseWith({ get: async () => ({ exists: false }) });
  expect(await readiness.checkDatabase({ firebase })).toMatchObject({ ready: true, database: 'firestore' });
  expect(firebase.reads.count).toBe(1);
});

test('not ready on the mock database, without asking it', async () => {
  const firebase = firebaseWith({ mock: true, get: async () => ({ exists: false }) });
  expect(await readiness.checkDatabase({ firebase })).toEqual({ ready: false, database: 'mock' });
  expect(firebase.reads.count).toBe(0);
});

test('not ready when the read fails or never answers', async () => {
  const failing = firebaseWith({ get: async () => { throw new Error('PERMISSION_DENIED'); } });
  expect(await readiness.checkDatabase({ firebase: failing })).toMatchObject({ ready: false, database: 'unreachable', error: 'PERMISSION_DENIED' });
  readiness._resetForTests();
  const hanging = firebaseWith({ get: () => new Promise(() => {}) });
  expect(await readiness.checkDatabase({ firebase: hanging, timeoutMs: 20 })).toMatchObject({ ready: false, database: 'unreachable' });
});

test('one answer serves every caller for a few seconds', async () => {
  const firebase = firebaseWith({ get: async () => ({ exists: false }) });
  let clock = 1000;
  const now = () => clock;
  await readiness.checkDatabase({ firebase, now });
  await readiness.checkDatabase({ firebase, now });
  expect(firebase.reads.count).toBe(1);
  clock += readiness.CACHE_MS + 1;
  await readiness.checkDatabase({ firebase, now });
  expect(firebase.reads.count).toBe(2);
});

test('only a load-test target says which project it is', () => {
  const env = { FIREBASE_PROJECT_ID: 'some-staging-project', K_SERVICE: 'circles-backend-staging', K_REVISION: 'r1' };
  expect(readiness.describe({ ready: true, database: 'firestore', ms: 12 }, env)).toEqual({ ready: true, database: 'firestore', ms: 12 });
  process.env.LOAD_TEST_TARGET = '1';
  expect(readiness.describe({ ready: true, database: 'firestore', ms: 12 }, env)).toEqual({
    ready: true, database: 'firestore', ms: 12, loadTestTarget: true,
    projectId: 'some-staging-project', service: 'circles-backend-staging', revision: 'r1'
  });
});

test('the endpoint answers 503 on the mock database', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.doMock('../../config/firebase', () => ({ usingMockDatabase: () => true }));
  let handler;
  jest.isolateModules(() => { handler = require('../readiness').readinessHandler; });
  const res = respond();
  await handler({}, res);
  expect(res.code).toBe(503);
  expect(res.body).toEqual({ ready: false, database: 'mock' });
  expect(res.headers['Cache-Control']).toBe('no-store');
  jest.dontMock('../../config/firebase');
  jest.restoreAllMocks();
});
