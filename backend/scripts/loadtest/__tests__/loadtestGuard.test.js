// The rules that keep the load-test tooling off production.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const guard = require('../lib/guard');

const PROD = guard.PRODUCTION_PROJECT_ID;
const SECRET = 'a'.repeat(40);

test('the project must be named, well-formed, and not production', () => {
  expect(guard.assertStagingProject('fc-staging-1')).toBe('fc-staging-1');
  expect(() => guard.assertStagingProject(undefined)).toThrow(/required/);
  expect(() => guard.assertStagingProject(true)).toThrow(/required/);
  expect(() => guard.assertStagingProject(PROD)).toThrow(/production/);
  expect(() => guard.assertStagingProject(`${PROD}-copy`)).toThrow(/production/);
  expect(() => guard.assertStagingProject('Bad_ID')).toThrow(/not a project id/);
});

test('the env file is parsed, not run, and never put in process.env', () => {
  const env = guard.parseEnvText('# note\nA=1\n B="two words"\nC=\'x\'\nnot a line\nD=a=b\n$(touch /tmp/nope)\n');
  expect(env).toEqual({ A: '1', B: 'two words', C: 'x', D: 'a=b' });
  expect(process.env.A).toBeUndefined();
});

test('an env file that points at production, or at another project, is refused', () => {
  expect(guard.checkStagingEnv({ FIREBASE_PROJECT_ID: 'fc-staging-1', JWT_SECRET: SECRET }, 'fc-staging-1')).toBeTruthy();
  expect(() => guard.checkStagingEnv({ FIREBASE_STORAGE_BUCKET: `${PROD}.firebasestorage.app`, JWT_SECRET: SECRET }, 'fc-staging-1')).toThrow(/production/);
  expect(() => guard.checkStagingEnv({ FIREBASE_PROJECT_ID: 'fc-other', JWT_SECRET: SECRET }, 'fc-staging-1')).toThrow(/not --project/);
  expect(() => guard.checkStagingEnv({ JWT_SECRET: 'short' }, 'fc-staging-1')).toThrow(/JWT_SECRET/);
});

test('the production .env is never read', () => {
  expect(() => guard.loadStagingEnv('fc-staging-1', path.join(os.tmpdir(), '.env'))).toThrow(/Refusing to read \.env/);
  expect(path.basename(guard.DEFAULT_ENV_FILE)).toBe('.env.staging');
});

test('production hosts are refused by name; the staging service and localhost are not', () => {
  ['api.favcircles.com', 'favcircles.com', 'app.favcircles.com', 'order.favcircles.com',
    'circles-backend-abc123-uc.a.run.app', 'circles-backend-1234567890.us-central1.run.app',
    `${PROD}.web.app`].forEach((host) => expect(guard.isProductionHost(host)).toBe(true));
  ['circles-backend-staging-abc123-uc.a.run.app', 'circles-backend-staging-1234567890.us-central1.run.app', 'localhost']
    .forEach((host) => expect(guard.isProductionHost(host)).toBe(false));
  expect(() => guard.assertTargetAllowed('https://api.favcircles.com')).toThrow(/production host/);
  expect(() => guard.assertTargetAllowed('http://circles-backend-staging-abc-uc.a.run.app')).toThrow(/https/);
  expect(guard.assertTargetAllowed('https://circles-backend-staging-abc-uc.a.run.app').hostname).toMatch(/staging/);
  expect(guard.assertTargetAllowed('http://127.0.0.1:8089').port).toBe('8089');
  expect(() => guard.assertTargetAllowed(undefined)).toThrow(/required/);
});

test('a server is a target only if it says it is the staging project', () => {
  const ok = { ready: true, database: 'firestore', loadTestTarget: true, projectId: 'fc-staging-1' };
  expect(guard.assertReadinessIsStaging(ok, 'fc-staging-1')).toBe(ok);
  // production answers without naming itself
  expect(() => guard.assertReadinessIsStaging({ ready: true, database: 'firestore' }, 'fc-staging-1')).toThrow(/deploy-staging/);
  expect(() => guard.assertReadinessIsStaging({ ...ok, projectId: PROD }, PROD)).toThrow(/production/);
  expect(() => guard.assertReadinessIsStaging({ ...ok, projectId: 'fc-other' }, 'fc-staging-1')).toThrow(/not --project/);
  expect(() => guard.assertReadinessIsStaging({ ...ok, ready: false, database: 'mock' }, 'fc-staging-1')).toThrow(/not ready/);
  expect(() => guard.assertReadinessIsStaging('<html>', 'fc-staging-1')).toThrow(/JSON/);
});

test('arguments: --a b, --a=b and bare flags', () => {
  expect(guard.parseArgs(['--project', 'p', '--users=5', '--dry-run', '--shard', '1/2', 'x'])).toEqual({ _: ['x'], project: 'p', users: '5', 'dry-run': true, shard: '1/2' });
});

describe('the scripts themselves', () => {
  const dir = path.join(__dirname, '..');
  const run = (script, args) => spawnSync(process.execPath, [path.join(dir, script), ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: os.tmpdir() } });

  test.each(['mint-users.js', 'seed.js', 'generator.js'])('%s refuses the production project and a missing one', (script) => {
    const prod = run(script, ['--project', PROD, '--users', '10', '--target', 'http://127.0.0.1:1', '--stages', '1:1s']);
    expect(prod.status).toBe(1);
    expect(prod.stderr).toMatch(/REFUSED: .*production project/);
    const none = run(script, ['--users', '10', '--target', 'http://127.0.0.1:1', '--stages', '1:1s']);
    expect(none.status).toBe(1);
    expect(none.stderr).toMatch(/REFUSED: --project is required/);
  });

  test('none of them loads dotenv or the server\'s own Firebase start-up', () => {
    ['mint-users.js', 'seed.js', 'generator.js', 'merge-results.js', 'stub-server.js', 'lib/guard.js', 'lib/transport.js', 'lib/phone.js'].forEach((file) => {
      const source = fs.readFileSync(path.join(dir, file), 'utf8');
      expect(source).not.toMatch(/require\(['"]dotenv['"]\)/);
      expect(source).not.toMatch(/config\/firebase['"]\)/);
      expect(source).not.toMatch(/initializeFirebase/);
    });
  });
});

describe('deploy-staging.sh', () => {
  const backend = path.join(__dirname, '..', '..', '..');
  // A copy in a scratch folder with its own .env.staging: the script only
  // ever reads the file beside it. DRY_RUN stops before gcloud.
  const sandbox = (envText) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-deploy-staging-'));
    fs.copyFileSync(path.join(backend, 'deploy-staging.sh'), path.join(dir, 'deploy-staging.sh'));
    if (envText !== null) fs.writeFileSync(path.join(dir, '.env.staging'), envText);
    return dir;
  };
  const deploy = (dir, env) => spawnSync('bash', [path.join(dir, 'deploy-staging.sh')], { encoding: 'utf8', env: { PATH: process.env.PATH, DRY_RUN: '1', ...env } });
  const good = `FIREBASE_PROJECT_ID=fc-staging-1\nJWT_SECRET=${SECRET}\nMESSAGE_POLL_SECONDS=60\n`;

  test('refuses without a project, with the production project, and without the env file', () => {
    expect(deploy(sandbox(good), {}).stderr).toMatch(/STAGING_PROJECT_ID is not set/);
    expect(deploy(sandbox(good), { STAGING_PROJECT_ID: PROD }).stderr).toMatch(/production project/);
    expect(deploy(sandbox(null), { STAGING_PROJECT_ID: 'fc-staging-1' }).stderr).toMatch(/\.env\.staging not found/);
  });

  test('refuses an env file that names production, another project, a vendor key, or a weak secret', () => {
    const p = { STAGING_PROJECT_ID: 'fc-staging-1' };
    expect(deploy(sandbox(`${good}FIREBASE_STORAGE_BUCKET=${PROD}.firebasestorage.app\n`), p).stderr).toMatch(/names the production project/);
    expect(deploy(sandbox(good.replace('fc-staging-1', 'fc-other-one')), p).stderr).toMatch(/is not STAGING_PROJECT_ID/);
    const vendor = deploy(sandbox(`${good}SMTP_HOST=smtp.example.test\nSTRIPE_SECRET_KEY=x\n`), p);
    expect(vendor.stderr).toMatch(/SMTP_HOST/);
    expect(vendor.stderr).toMatch(/STRIPE_SECRET_KEY/);
    expect(deploy(sandbox('JWT_SECRET=short\n'), p).stderr).toMatch(/at least 32 characters/);
    [deploy(sandbox(`${good}SMTP_HOST=x\n`), p), deploy(sandbox('JWT_SECRET=short\n'), p)].forEach((r) => expect(r.status).toBe(1));
  });

  test('a dry run names the staging project, forces the safety switches, mirrors production sizes, and shows no value', () => {
    const result = deploy(sandbox(good), { STAGING_PROJECT_ID: 'fc-staging-1' });
    expect(result.status).toBe(0);
    const out = result.stdout;
    expect(out).toMatch(/gcloud run deploy circles-backend-staging/);
    expect(out).toMatch(/--project fc-staging-1/);
    ['--cpu 1', '--memory 512Mi', '--concurrency 20', '--min-instances 2', '--max-instances 100', '--timeout 600', '--cpu-boost', '--startup-probe'].forEach((flag) => expect(out).toContain(flag));
    ['NODE_ENV', 'OUTBOUND_EMAIL_DISABLED', 'PUSH_DISABLED', 'ADMIN_ALERTS_DISABLED', 'REQUIRE_REAL_DATABASE', 'LOAD_TEST_TARGET',
      'RATE_LIMIT_GENERAL_MAX', 'RATE_LIMIT_MESSAGE_MAX', 'RATE_LIMIT_AUTH_MAX', 'RATE_LIMIT_UPLOAD_MAX', 'MESSAGE_POLL_SECONDS'].forEach((name) => expect(out).toContain(name));
    expect(out).not.toContain(SECRET);
    expect(out).not.toContain(PROD.concat('.'));
    expect(out).not.toMatch(/--set-secrets|config set project/);
  });

  test('sizes can be overridden for an experiment', () => {
    const out = deploy(sandbox(good), { STAGING_PROJECT_ID: 'fc-staging-1', STAGING_CONCURRENCY: '80', STAGING_MAX_INSTANCES: '700' }).stdout;
    expect(out).toContain('--concurrency 80');
    expect(out).toContain('56000 at once');
  });

  test('both staging scripts pass a syntax check and the index script refuses production', () => {
    execFileSync('bash', ['-n', path.join(backend, 'deploy-staging.sh')]);
    execFileSync('bash', ['-n', path.join(backend, 'deploy-indexes-staging.sh')]);
    const result = spawnSync('bash', [path.join(backend, 'deploy-indexes-staging.sh')], { encoding: 'utf8', env: { PATH: process.env.PATH, STAGING_PROJECT_ID: PROD, DRY_RUN: '1' } });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/production project/);
  });
});
