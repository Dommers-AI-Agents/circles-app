// Every backend file is checked for names used without being defined
// (2026-12-05: storefront saves wrote the menu and then answered 500 with
// "req is not defined" — a helper used a name its caller never passed).
// Node only throws when such a line runs, so the suite catches it first.
const path = require('path');
const { ESLint } = require('eslint');

jest.setTimeout(120000);

test('no backend file uses an undefined name', async () => {
  const eslint = new ESLint({
    cwd: path.join(__dirname, '..'),
    useEslintrc: false,
    baseConfig: {
      root: true,
      env: { node: true, es2022: true, jest: true },
      parserOptions: { ecmaVersion: 2022 },
      rules: { 'no-undef': 'error' },
      ignorePatterns: ['node_modules/', 'coverage/', 'public/']
    }
  });
  const results = await eslint.lintFiles(['**/*.js']);
  const problems = results.flatMap((r) => r.messages
    .filter((m) => m.ruleId === 'no-undef' || m.fatal)
    .map((m) => `${path.relative(path.join(__dirname, '..'), r.filePath)}:${m.line} ${m.message}`));
  expect(problems).toEqual([]);
});
