const test = require('node:test');
const assert = require('node:assert');
const { orderingPage, requestGuard, isPublicAddress } = require('./guard');

test('only ordering pages open', () => {
  assert.strictEqual(orderingPage('https://finderscoffee.square.site/?location=L21&menu=#QRO7'), 'https://finderscoffee.square.site/?location=L21&menu=#QRO7');
  assert.strictEqual(orderingPage('http://order.toasttab.com/online/x'), 'https://order.toasttab.com/online/x');
  assert.strictEqual(orderingPage('https://example.com/menu'), null);
  assert.strictEqual(orderingPage('https://user:pw@x.square.site/'), null);
  assert.strictEqual(orderingPage('https://x.square.site:8443/'), null);
  assert.strictEqual(orderingPage('file:///etc/passwd'), null);
});

test('every request: https to public addresses only', async () => {
  const lookup = async (host) => ({ 'cdn.example.com': [{ address: '93.184.216.34' }], 'evil.example.com': [{ address: '169.254.169.254' }], 'mixed.example.com': [{ address: '8.8.8.8' }, { address: '10.0.0.1' }] }[host] || []);
  const ok = requestGuard({ lookup });
  assert.strictEqual(await ok('https://cdn.example.com/app.js'), true);
  assert.strictEqual(await ok('http://cdn.example.com/app.js'), false);
  assert.strictEqual(await ok('https://evil.example.com/'), false);
  assert.strictEqual(await ok('https://mixed.example.com/'), false);
  assert.strictEqual(await ok('https://169.254.169.254/computeMetadata/v1/'), false);
  assert.strictEqual(await ok('https://metadata.google.internal/'), false);
  assert.strictEqual(await ok('https://[::1]/'), false);
  assert.strictEqual(await ok('https://cdn.example.com:8080/'), false);
  assert.strictEqual(await ok('data:text/plain,hi'), true);
  assert.strictEqual(isPublicAddress('192.0.78.9'), true);
});
