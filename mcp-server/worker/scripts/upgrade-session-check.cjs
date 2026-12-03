#!/usr/bin/env node
/**
 * Proves a session made on one OAuth-provider version survives a library
 * upgrade (the 0.8 -> 1.x "resource your existing grants carry" check).
 *
 *   node upgrade-session-check.cjs before   # against the OLD Worker: throwaway
 *        password user, password sign-in with resource=<canonical>, saves tokens
 *   node upgrade-session-check.cjs after    # against the NEW Worker, same KV:
 *        old access token works, refresh (with and without resource) works,
 *        refreshed token works; deletes the throwaway user
 *
 * BASE defaults to the local `wrangler dev --local-protocol https --port 8788`.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createRequire } = require('module');

const BASE = (process.env.BASE || 'https://localhost:8788').replace(/\/$/, '');
const RESOURCE = 'https://mcp.favcircles.com/mcp';
const STATE = process.env.STATE_FILE || '/tmp/upgrade-session-check.json';
const backendDir = path.join(__dirname, '../../../backend');
const br = createRequire(path.join(backendDir, 'scripts/_resolver.js'));
br('dotenv').config({ path: path.join(backendDir, '.env') });
const { initializeApp, cert } = br('firebase-admin/app');
const { getAuth } = br('firebase-admin/auth');
const { getFirestore } = br('firebase-admin/firestore');
initializeApp({ credential: cert(require(path.join(backendDir, 'config/firebase-service-account.json'))), projectId: 'circles-app-83b67' });

let failures = 0;
const check = (label, ok, detail) => { if (ok) console.log(`  PASS  ${label}`); else { failures++; console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`); } };
const form = (o) => new URLSearchParams(o);

async function mcpWhoAmI(accessToken) {
  const h = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${accessToken}` };
  const init = await fetch(`${BASE}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'upgrade-check', version: '0' } } }) });
  const sid = init.headers.get('mcp-session-id');
  await init.text();
  if (init.status !== 200) return { status: init.status, text: '' };
  if (sid) h['Mcp-Session-Id'] = sid;
  await (await fetch(`${BASE}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) })).text();
  const r = await fetch(`${BASE}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_current_user', arguments: {} } }) });
  return { status: r.status, text: await r.text() };
}

async function before() {
  const tag = crypto.randomBytes(5).toString('hex');
  const uid = `mcp-upgrade-test-${tag}`, email = `${uid}@example.com`;
  const password = `Pw-${crypto.randomBytes(9).toString('base64url')}9a`;
  await getAuth().createUser({ uid, email, password, emailVerified: true });
  await getFirestore().collection('users').doc(uid).set({ email, displayName: 'MCP Upgrade Test', isTestAccount: true, createdAt: new Date().toISOString() });
  fs.writeFileSync(STATE, JSON.stringify({ uid }));
  const redirectUri = 'http://localhost:19292/callback';
  const client = await (await fetch(`${BASE}/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'upgrade-check', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }) })).json();
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const page = await fetch(`${BASE}/authorize?${form({ response_type: 'code', client_id: client.client_id, redirect_uri: redirectUri, state: 's', code_challenge: challenge, code_challenge_method: 'S256', resource: RESOURCE, scope: 'favcircles:read favcircles:write' })}`);
  const tx = ((await page.text()).match(/name="tx" id="tx" value="([^"]+)"/) || [])[1];
  const post = await fetch(`${BASE}/authorize`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ tx, email, password }), redirect: 'manual' });
  const code = new URL(post.headers.get('location') || 'http://x/').searchParams.get('code');
  check('signed in, code issued', !!code, `status ${post.status}`);
  const tok = await (await fetch(`${BASE}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: client.client_id, code_verifier: verifier, resource: RESOURCE }) })).json();
  check('tokens issued', !!tok.access_token && !!tok.refresh_token, JSON.stringify(tok).slice(0, 120));
  const me = await mcpWhoAmI(tok.access_token);
  check('tool call works before upgrade', me.text.includes('MCP Upgrade Test'), `status ${me.status}`);
  fs.writeFileSync(STATE, JSON.stringify({ uid, clientId: client.client_id, access: tok.access_token, refresh: tok.refresh_token }));
}

async function after() {
  const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  try {
    const me1 = await mcpWhoAmI(s.access);
    check('pre-upgrade access token still works', me1.text.includes('MCP Upgrade Test'), `status ${me1.status}`);
    const r1 = await fetch(`${BASE}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ grant_type: 'refresh_token', refresh_token: s.refresh, client_id: s.clientId, resource: RESOURCE }) });
    const t1 = await r1.json();
    check('refresh with resource works', !!t1.access_token, JSON.stringify(t1).slice(0, 160));
    const me2 = await mcpWhoAmI(t1.access_token);
    check('refreshed token works', me2.text.includes('MCP Upgrade Test'), `status ${me2.status}`);
    const r2 = await fetch(`${BASE}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ grant_type: 'refresh_token', refresh_token: t1.refresh_token || s.refresh, client_id: s.clientId }) });
    const t2 = await r2.json();
    check('refresh without resource works', !!t2.access_token, JSON.stringify(t2).slice(0, 160));
  } finally {
    await getFirestore().collection('users').doc(s.uid).delete().catch(() => {});
    await getAuth().deleteUser(s.uid).catch(() => {});
    console.log('cleanup: throwaway user deleted');
  }
}

(process.argv[2] === 'after' ? after() : before())
  .then(() => { console.log(failures ? `FAILED (${failures})` : 'PASSED'); process.exit(failures ? 1 : 0); })
  .catch(async (e) => { console.error('error:', String(e.message).split('\n')[0]); process.exit(1); });
