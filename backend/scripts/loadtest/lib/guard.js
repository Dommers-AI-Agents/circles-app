// backend/scripts/loadtest/lib/guard.js
//
// The rules that keep load-test tooling off production. Every script here
// goes through these before it touches a network or a database:
//  - the project must be named on the command line (--project), must not be
//    the production project, and every other source of a project id (the env
//    file, a credentials file) must agree with it;
//  - configuration comes ONLY from backend/.env.staging, read by this parser
//    (never dotenv's default, which loads the production .env);
//  - a target URL is refused when it is a production host, and accepted only
//    after its /readiness names the staging project (see generator.js).
// No backend module is required from this file: several of them bind to a
// database the moment they are loaded.
const fs = require('fs');
const path = require('path');
const os = require('os');

const PRODUCTION_PROJECT_ID = 'circles-app-83b67';
const STAGING_SERVICE = 'circles-backend-staging';
const DEFAULT_ENV_FILE = path.join(__dirname, '..', '..', '..', '.env.staging');

class GuardError extends Error {}
const refuse = (message) => { throw new GuardError(message); };

/** `--name value`, `--name=value` and bare `--flag` (true). Pure. */
function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const item = argv[i];
    if (!item.startsWith('--')) { args._.push(item); continue; }
    const eq = item.indexOf('=');
    if (eq > 2) { args[item.slice(2, eq)] = item.slice(eq + 1); continue; }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { args[item.slice(2)] = next; i++; } else args[item.slice(2)] = true;
  }
  return args;
}

/** The project a script may write to: named, well-formed, and not production. Pure. */
function assertStagingProject(project) {
  if (!project || project === true) refuse('--project is required: the STAGING Firebase project id.');
  const id = String(project).trim();
  if (id.includes(PRODUCTION_PROJECT_ID)) refuse(`--project ${id} is the production project. Load-test tooling never runs there.`);
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(id)) refuse(`--project ${id} is not a project id.`);
  return id;
}

/** KEY=VALUE lines of an env file as an object. Nothing is put in process.env. Pure. */
function parseEnvText(text) {
  const out = {};
  String(text).split(/\r?\n/).forEach((line) => {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!m) return;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    out[m[1]] = value;
  });
  return out;
}

/** What .env.staging says, checked against the project the script was given. Pure. */
function checkStagingEnv(env, project) {
  const text = Object.values(env).join('\n');
  if (text.includes(PRODUCTION_PROJECT_ID)) refuse('.env.staging names the production project or bucket.');
  if (env.FIREBASE_PROJECT_ID && env.FIREBASE_PROJECT_ID !== project) {
    refuse(`.env.staging has FIREBASE_PROJECT_ID=${env.FIREBASE_PROJECT_ID}, not --project ${project}.`);
  }
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) refuse('.env.staging needs a JWT_SECRET of 32+ characters made for staging alone.');
  return env;
}

function loadStagingEnv(project, file = DEFAULT_ENV_FILE) {
  if (path.basename(file) === '.env') refuse('Refusing to read .env: that is the production configuration. Use .env.staging.');
  if (!fs.existsSync(file)) refuse(`${file} not found. Copy backend/.env.staging.example to backend/.env.staging and fill it in.`);
  return checkStagingEnv(parseEnvText(fs.readFileSync(file, 'utf8')), project);
}

/** Hosts that are production whatever else is true. Pure. */
function isProductionHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (host === 'favcircles.com' || host.endsWith('.favcircles.com')) return true;
  if (host === 'circles-app.com' || host.endsWith('.circles-app.com')) return true;
  if (host.includes(PRODUCTION_PROJECT_ID)) return true;
  // Cloud Run names: circles-backend-<hash>-uc.a.run.app is production;
  // only the service called circles-backend-staging is not.
  if (host.endsWith('.run.app') && host.startsWith('circles-backend') && !host.startsWith(`${STAGING_SERVICE}-`)) return true;
  return false;
}

/** A target the generator may hit, as a URL object. Pure. */
function assertTargetAllowed(target) {
  if (!target || target === true) refuse('--target is required: the staging service URL printed by deploy-staging.sh.');
  let url;
  try { url = new URL(String(target)); } catch (_) { refuse(`--target ${target} is not a URL.`); }
  if (isProductionHost(url.hostname)) refuse(`--target ${url.hostname} is a production host. The generator never runs against production.`);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) refuse('--target must be https (http is allowed for localhost only).');
  return url;
}

/**
 * The second, stronger check: what the server itself says on /readiness.
 * Only a copy deployed by deploy-staging.sh (LOAD_TEST_TARGET=1) names its
 * project, so production, which never says, can never pass. Pure.
 */
function assertReadinessIsStaging(body, project) {
  if (!body || typeof body !== 'object') refuse('/readiness did not answer with JSON: this is not a staging copy of the server.');
  if (body.loadTestTarget !== true) refuse('/readiness does not say loadTestTarget: this server was not deployed by deploy-staging.sh.');
  if (!body.projectId || String(body.projectId).includes(PRODUCTION_PROJECT_ID)) refuse('/readiness names the production project (or none).');
  if (body.projectId !== project) refuse(`/readiness says project ${body.projectId}, not --project ${project}.`);
  if (body.ready !== true || body.database !== 'firestore') refuse(`The server is not ready on a real database (database: ${body.database}).`);
  return body;
}

/**
 * Firestore of the staging project, and nothing else. The project is set
 * explicitly; a credentials file for another project is refused before use.
 */
function initStagingFirestore(project, { credentials } = {}) {
  assertStagingProject(project);
  const keyFile = credentials || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  const admin = require('firebase-admin');
  if (admin.apps.length > 0) refuse('Firebase was already initialized in this process.');
  let credential;
  if (keyFile) {
    const key = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
    if (key.project_id && key.project_id !== project) {
      refuse(`The credentials file is for project ${key.project_id}, not --project ${project}.`);
    }
    if (key.type === 'service_account') credential = admin.credential.cert(key);
  }
  // The backend's own modules read these: point them at staging too
  process.env.FIREBASE_PROJECT_ID = project;
  process.env.GCLOUD_PROJECT = project;
  process.env.GOOGLE_CLOUD_PROJECT = project;
  delete process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  admin.initializeApp({ projectId: project, ...(credential ? { credential } : {}) });
  const db = admin.firestore();
  db.settings({ ignoreUndefinedProperties: true });
  return { admin, db };
}

/** Where tokens, checkpoints and results live: outside the repo, so a deploy never uploads them. */
function dataDir(project, override) {
  const dir = override ? path.resolve(String(override)) : path.join(os.homedir(), '.favcircles-loadtest', project);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** Run a script's main(), printing a refusal plainly. */
function run(main) {
  main().catch((error) => {
    if (error instanceof GuardError) console.error(`\nREFUSED: ${error.message}\n`);
    else console.error(error);
    process.exit(1);
  });
}

module.exports = {
  PRODUCTION_PROJECT_ID, STAGING_SERVICE, DEFAULT_ENV_FILE, GuardError,
  parseArgs, assertStagingProject, parseEnvText, checkStagingEnv, loadStagingEnv,
  isProductionHost, assertTargetAllowed, assertReadinessIsStaging, initStagingFirestore, dataDir, run
};
