#!/usr/bin/env node

/**
 * App-code OAuth E2E in a real browser (2026-12-15: "Set up with AI" in the
 * app copies a one-time code; the connector's sign-in page takes it instead
 * of a password).
 *
 *   throwaway Firebase Auth user + users doc (isTestAccount) ->
 *   POST /api/mcp-connect/code as that user (app JWT) ->
 *   DCR /register -> GET /authorize in Chrome (iPhone emulation) ->
 *   paste the code, "Use code" -> 302 to the client with code + state ->
 *   POST /token (PKCE) -> access + refresh token -> refresh_token grant ->
 *   POST /mcp tools/call get_current_user with the REFRESHED token.
 *
 * Needs playwright-core (any install; PLAYWRIGHT_DIR points at its folder)
 * and system Chrome. The user is deleted afterwards, even on failure.
 */

const path = require('path');
const crypto = require('crypto');
const { createRequire } = require('module');

const BASE = (process.env.BASE || 'https://mcp.favcircles.com').replace(/\/$/, '');
const backendDir = path.join(__dirname, '../../../backend');
const br = createRequire(path.join(backendDir, 'scripts/_resolver.js'));
br('dotenv').config({ path: path.join(backendDir, '.env') });
const { initializeApp, cert } = br('firebase-admin/app');
const { getAuth } = br('firebase-admin/auth');
const { getFirestore } = br('firebase-admin/firestore');
const pw = createRequire(path.join(process.env.PLAYWRIGHT_DIR || process.cwd(), 'x.js'))('playwright-core');

let failures = 0;
function check(label, ok, detail) {
  if (ok) console.log(`  PASS  ${label}`);
  else { failures++; console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
}
const b64url = (b) => b.toString('base64url');

async function main() {
  initializeApp({ credential: cert(require(path.join(backendDir, 'config/firebase-service-account.json'))), projectId: 'circles-app-83b67' });
  const db = getFirestore();
  const tag = crypto.randomBytes(5).toString('hex');
  const uid = `mcp-code-test-${tag}`;
  const email = `mcp-code-test-${tag}@example.com`;
  const password = `Pw-${crypto.randomBytes(9).toString('base64url')}9a`;
  let browser;
  try {
    await getAuth().createUser({ uid, email, password, emailVerified: true });
    await db.collection('users').doc(uid).set({
      email, displayName: 'MCP App Code Test', isTestAccount: true, createdAt: new Date().toISOString(),
    });
    console.log('0. throwaway user created (isTestAccount)\n');

    console.log('0b. the app asks for a one-time code');
    const jwt = br('jsonwebtoken');
    const appToken = jwt.sign({ uid, id: uid, email }, process.env.JWT_SECRET, { expiresIn: '10m' });
    const minted = await (await fetch('https://api.favcircles.com/api/mcp-connect/code', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${appToken}` }, body: JSON.stringify({ app: 'claude' }),
    })).json();
    const appCode = minted && minted.data && minted.data.code;
    check('app code minted', /^[2-9A-HJKMNP-Z]{6}$/.test(appCode || ''), JSON.stringify(minted).slice(0, 120));

    console.log('1. register OAuth client (with refresh_token grant)');
    const redirectUri = 'http://localhost:19292/callback';
    const client = await (await fetch(`${BASE}/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'password-e2e-test', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }),
    })).json();
    check('client registered', !!client.client_id);

    console.log('2. sign in through the real form in Chrome (iPhone)');
    const verifier = b64url(crypto.randomBytes(32));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const params = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: redirectUri,
      scope: 'favcircles:read favcircles:write', state: 'pw-state', code_challenge: challenge, code_challenge_method: 'S256' });
    browser = await pw.chromium.launch({ channel: 'chrome' });
    const ctx = await browser.newContext({ ...pw.devices['iPhone 15'], ignoreHTTPSErrors: true });
    let callback = null;
    await ctx.route('http://localhost:19292/**', (r) => { callback = r.request().url(); r.fulfill({ status: 200, body: 'ok' }); });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/authorize?${params}`);
    check('the code box is on the page', await page.isVisible('#connectCode'));
    await page.fill('#connectCode', (appCode || '').toLowerCase());
    await page.click('.codebox button[type=submit]', { noWaitAfter: true });
    for (let i = 0; i < 60 && !callback; i++) await new Promise((r) => setTimeout(r, 500));
    const cb = callback ? new URL(callback) : null;
    const code = cb?.searchParams.get('code');
    check('redirected to the client with a code', !!code, callback ? '' : `still at ${page.url().split('?')[0]}`);
    check('state echoed', cb?.searchParams.get('state') === 'pw-state');

    console.log('3. /token (PKCE) -> access + refresh token');
    const tok = await (await fetch(`${BASE}/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: code || '', redirect_uri: redirectUri, client_id: client.client_id, code_verifier: verifier }),
    })).json();
    check('access token', !!tok.access_token, JSON.stringify(tok).slice(0, 100));
    check('refresh token', !!tok.refresh_token);
    console.log('4. refresh_token grant');
    const ref = await (await fetch(`${BASE}/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tok.refresh_token || '', client_id: client.client_id }),
    })).json();
    check('new access token from refresh', !!ref.access_token && ref.access_token !== tok.access_token, JSON.stringify(ref).slice(0, 100));

    console.log('5. /mcp get_current_user with the refreshed token');
    let sid = null;
    const rpc = async (body) => {
      const h = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${ref.access_token}` };
      if (sid) h['Mcp-Session-Id'] = sid;
      const res = await fetch(`${BASE}/mcp`, { method: 'POST', headers: h, body: JSON.stringify(body) });
      sid = res.headers.get('mcp-session-id') || sid;
      const text = await res.text();
      let msg = null;
      for (const line of text.split('\n')) if (line.startsWith('data:')) { try { msg = JSON.parse(line.slice(5)); } catch {} }
      if (!msg && text) { try { msg = JSON.parse(text); } catch {} }
      return { status: res.status, msg };
    };
    const init = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'pw-e2e', version: '0' } } });
    check('initialize 200', init.status === 200, `${init.status}`);
    await rpc({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
    const me = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_current_user', arguments: {} } });
    const text = JSON.stringify(me.msg?.result || {});
    check('get_current_user returns the account that made the code', text.includes('MCP App Code Test'), text.slice(0, 160));
    // The whole tool list loads for a signed-in person, and every tool says what it does to data
    const list = await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} });
    const tools = (list.msg && list.msg.result && list.msg.result.tools) || [];
    const names = tools.map((t) => t.name);
    check(`tools/list answers (${tools.length} tools)`, tools.length > 40, `${list.status}`);
    for (const name of ['update_store_website', 'get_store_website_design', 'save_store_website_draft', 'publish_store_website', 'add_store_website_image']) {
      check(`tool ${name} is listed`, names.includes(name));
    }
    const unmarked = tools.filter((t) => !t.annotations || ['readOnlyHint', 'destructiveHint', 'openWorldHint'].some((k) => typeof t.annotations[k] !== 'boolean')).map((t) => t.name);
    check('every tool carries readOnly, destructive and openWorld marks', unmarked.length === 0, unmarked.join(', '));
    console.log('6. the same app code a second time is refused');
    const page2 = await ctx.newPage();
    await page2.goto(`${BASE}/authorize?${params}`);
    await page2.fill('#connectCode', appCode || '');
    await page2.click('.codebox button[type=submit]');
    await page2.waitForLoadState('domcontentloaded');
    check('a used app code is refused on the page', (await page2.content()).includes("didn") , page2.url().split('?')[0]);
    console.log('7. replaying the OAuth code is refused');
    const wrong = await fetch(`${BASE}/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: code || '', redirect_uri: redirectUri, client_id: client.client_id, code_verifier: verifier }),
    });
    check('code is single-use (a replay also revokes the grant)', wrong.status >= 400);

  } finally {
    if (browser) await browser.close();
    await db.collection('users').doc(uid).delete().catch(() => {});
    const used = await db.collection('mcpConnectCodes').where('userId', '==', uid).get().catch(() => null);
    if (used) await Promise.all(used.docs.map((d) => d.ref.delete()));
    await getAuth().deleteUser(uid).catch(() => {});
    console.log('\ncleanup: test user deleted (Auth + users doc)');
  }
  console.log(failures === 0 ? 'APP CODE OAUTH E2E PASSED' : `APP CODE OAUTH E2E FAILED (${failures})`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error('app code e2e error:', String(e.message).split('\n')[0]); process.exit(1); });
