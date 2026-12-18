// backend/services/readiness.js
//
// Can this copy of the server reach its database? `GET /` and
// `/api/tasks/health` answer without touching Firestore, so a server on the
// mock database, or one whose credentials do not work, still looked healthy.
// This does one real read of one (missing) document: the cheapest question
// Firestore answers.
//
// Used by: a Cloud Run startup/liveness probe, and the load generator's
// check before it sends anything (scripts/loadtest/generator.js).
const flags = require('../config/flags');

const PROBE_COLLECTION = '_readiness';
const PROBE_DOC = 'probe';
const READ_TIMEOUT_MS = 4000;
// One answer serves every caller for this long: the endpoint is public, and
// must not become a way to run up reads.
const CACHE_MS = 5000;

let cached = null; // { at, result }

const withTimeout = (promise, ms) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`no answer from the database in ${ms} ms`)), ms);
  if (timer.unref) timer.unref();
  promise.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
});

/**
 * @returns {Promise<{ ready: boolean, database: 'firestore'|'mock'|'unreachable', ms?: number, error?: string }>}
 */
async function checkDatabase(deps = {}) {
  const firebase = deps.firebase || require('../config/firebase');
  const now = deps.now || Date.now;
  const timeoutMs = deps.timeoutMs || READ_TIMEOUT_MS;
  if (firebase.usingMockDatabase()) return { ready: false, database: 'mock' };
  if (cached && now() - cached.at < CACHE_MS) return cached.result;
  const started = now();
  let result;
  try {
    await withTimeout(firebase.getFirestore().collection(PROBE_COLLECTION).doc(PROBE_DOC).get(), timeoutMs);
    result = { ready: true, database: 'firestore', ms: now() - started };
  } catch (error) {
    result = { ready: false, database: 'unreachable', ms: now() - started, error: error.message };
  }
  cached = { at: now(), result };
  return result;
}

/**
 * What the endpoint answers. Only a copy marked as a load-test target
 * (LOAD_TEST_TARGET=1, set by deploy-staging.sh and nowhere else) says which
 * project it is: the load generator refuses any server that does not name
 * the staging project it was told to hit.
 */
function describe(result, env = process.env) {
  const body = { ready: result.ready, database: result.database };
  if (result.ms !== undefined) body.ms = result.ms;
  if (flags.loadTestTarget()) {
    body.loadTestTarget = true;
    body.projectId = env.FIREBASE_PROJECT_ID || null;
    body.service = env.K_SERVICE || null;
    body.revision = env.K_REVISION || null;
  }
  return body;
}

/** GET /readiness: 200 when the database answered, 503 otherwise. */
async function readinessHandler(req, res) {
  try {
    const result = await checkDatabase();
    if (!result.ready && result.error) console.error(`🩺 readiness: ${result.database}: ${result.error}`);
    res.set('Cache-Control', 'no-store');
    res.status(result.ready ? 200 : 503).json(describe(result));
  } catch (error) {
    // Answered, never left hanging: a probe that gets no answer reads as a timeout
    console.error(`🩺 readiness: check failed: ${error.message}`);
    if (!res.headersSent) res.status(503).json({ ready: false, database: 'unknown' });
  }
}

const _resetForTests = () => { cached = null; };

module.exports = { checkDatabase, describe, readinessHandler, _resetForTests, CACHE_MS, PROBE_COLLECTION };
