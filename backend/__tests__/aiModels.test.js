// Every AI model the backend calls is chosen in config/aiModels.js, so a
// review of newer models has one place to change (Wes, 2026-12-05).
const fs = require('fs');
const path = require('path');
const { JOBS, PRICES, modelFor, costCents } = require('../config/aiModels');

const ROOT = path.join(__dirname, '..');
const SKIP = new Set(['node_modules', 'coverage', 'public', '__tests__', '.git']);
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  if (SKIP.has(d.name)) return [];
  const p = path.join(dir, d.name);
  return d.isDirectory() ? files(p) : (d.name.endsWith('.js') ? [p] : []);
});

test('no service names a Claude model outside config/aiModels.js', () => {
  const stray = files(ROOT)
    .filter((f) => !f.endsWith(path.join('config', 'aiModels.js')))
    .flatMap((f) => (fs.readFileSync(f, 'utf8').match(/['"`]claude-(?:haiku|sonnet|opus|fable|mythos)-[0-9][0-9a-z-]*['"`]/g) || [])
      .map((m) => `${path.relative(ROOT, f)}: ${m}`));
  expect(stray).toEqual([]);
});

test('every Claude job has a price', () => {
  for (const [job, { model }] of Object.entries(JOBS)) {
    if (model.startsWith('claude-')) expect([job, PRICES[model]]).toEqual([job, expect.any(Array)]);
  }
});

test('an environment variable overrides a job', () => {
  process.env.SCAN_MENU_MODEL = 'claude-sonnet-5-5';
  expect(modelFor('scanMenu')).toBe('claude-sonnet-5-5');
  delete process.env.SCAN_MENU_MODEL;
  expect(modelFor('scanMenu')).toBe(JOBS.scanMenu.model);
});

test('cost in cents', () => {
  expect(costCents({ input_tokens: 1e6, output_tokens: 1e6 }, 'claude-haiku-5-5')).toBeCloseTo(60);
  expect(costCents({ inputTokens: 9535, outputTokens: 3897 }, 'claude-haiku-4-5')).toBeCloseTo(2.9, 1);
});
