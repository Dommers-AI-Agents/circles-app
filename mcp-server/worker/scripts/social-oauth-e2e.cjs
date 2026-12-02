#!/usr/bin/env node

/**
 * Social sign-in OAuth E2E — proves the FULL pipeline a ChatGPT/Claude
 * connector uses, with a Google/Firebase-style credential and no password:
 *
 *   admin SDK custom token -> real Firebase ID token (identitytoolkit REST)
 *   -> DCR /register -> GET /authorize (login page has social buttons)
 *   -> GET /authorize/social/return (fragment hand-off page)
 *   -> POST /authorize/social/complete with the token + signed tx + the
 *      browser-binding cookie (the popup-free Google path; no email/password)
 *   -> 302 redirect with code -> POST /token (PKCE) -> access token
 *   -> POST /mcp tools/call list_circles with the OAuth token
 *
 * Negative checks: no/wrong cookie, tampered tx, expired tx, cancelled,
 * garbage token, unknown provider. The inline idToken POST (Facebook popup) still works.
 * No secrets are printed. Uses backend/.env + the Firebase service account.
 */

const path = require('path');
const crypto = require('crypto');
const { createRequire } = require('module');

const BASE = (process.env.BASE || 'https://mcp.favcircles.com').replace(/\/$/, '');
const backendDir = path.join(__dirname, '../../../backend');
const backendRequire = createRequire(path.join(backendDir, 'scripts/_resolver.js'));
backendRequire('dotenv').config({ path: path.join(backendDir, '.env') });

const { initializeApp, cert } = backendRequire('firebase-admin/app');
const { getAuth } = backendRequire('firebase-admin/auth');

let failures = 0;
function check(label, condition, detail) {
  if (condition) console.log(`  PASS  ${label}`);
  else { failures++; console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
}
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function mintFirebaseIdToken() {
  const serviceAccount = require(path.join(backendDir, 'config/firebase-service-account.json'));
  initializeApp({ credential: cert(serviceAccount), projectId: 'circles-app-83b67' });

  // Same uid the dev account's users doc uses (looked up by email).
  const { getFirestore } = backendRequire('firebase-admin/firestore');
  const users = await getFirestore().collection('users').where('email', '==', 'sgroiwes@gmail.com').limit(1).get();
  const uid = users.docs[0].id;

  const customToken = await getAuth().createCustomToken(uid);
  const apiKey = process.env.FIREBASE_API_KEY;
  if (!apiKey) throw new Error('FIREBASE_API_KEY missing from backend/.env');
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: customToken, returnSecureToken: true }),
  });
  const data = await res.json();
  if (!res.ok || !data.idToken) throw new Error(`custom-token exchange failed: ${data?.error?.message || res.status}`);
  return data.idToken; // a REAL Firebase ID token, like the Google popup returns
}

async function main() {
  console.log(`Target: ${BASE}\n`);
  const idToken = await mintFirebaseIdToken();
  console.log('0. minted real Firebase ID token for dev user (in-process)\n');

  console.log('1. register OAuth client');
  const redirectUri = 'http://localhost:19292/callback';
  const reg = await fetch(`${BASE}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'social-e2e-test', redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none', grant_types: ['authorization_code'], response_types: ['code'],
    }),
  });
  const client = await reg.json();
  check('client registered', !!client.client_id, JSON.stringify(client).slice(0, 120));

  console.log('2. GET /authorize — page offers social sign-in');
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const params = new URLSearchParams({
    response_type: 'code', client_id: client.client_id, redirect_uri: redirectUri,
    scope: '', state: 'st123', code_challenge: challenge, code_challenge_method: 'S256',
  });
  const page = await fetch(`${BASE}/authorize?${params}`);
  const html = await page.text();
  check('login page 200', page.status === 200, `${page.status}`);
  check('Google button present', html.includes('Continue with Google'));
  check('Facebook button present', html.includes('Continue with Facebook'));
  const tx = (html.match(/name="tx" id="tx" value="([^"]+)"/) || [])[1];
  check('signed tx present', !!tx);
  check('Google is a full-page redirect (no popup)', !html.includes('signInWithPopup') && html.includes('mcp-signin.html') && html.includes('?start=google&tx='));
  const setCookie = page.headers.get('set-cookie') || '';
  const nonce = (setCookie.match(/__Host-fc_authtx=([A-Za-z0-9_-]+)/) || [])[1];
  check('browser-binding cookie set (Secure, HttpOnly, SameSite=Lax)',
    !!nonce && /Secure/i.test(setCookie) && /HttpOnly/i.test(setCookie) && /SameSite=Lax/i.test(setCookie), setCookie.slice(0, 80));
  const cookie = `__Host-fc_authtx=${nonce}`;

  console.log('3. GET /authorize/social/return — fragment hand-off page');
  const ret = await fetch(`${BASE}/authorize/social/return`);
  const retHtml = await ret.text();
  const csp = ret.headers.get('content-security-policy') || '';
  check('return page 200, no-store, CSP without form-action (it would block the redirect to the client)', ret.status === 200
    && (ret.headers.get('cache-control') || '').includes('no-store')
    && csp.includes("default-src 'none'") && !csp.includes('form-action'));
  check('return page posts to /authorize/social/complete', retHtml.includes('action="/authorize/social/complete"'));

  const complete = (fields, cookieHeader) => fetch(`${BASE}/authorize/social/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookieHeader ? { Cookie: cookieHeader } : {}) },
    body: new URLSearchParams(fields),
    redirect: 'manual',
  });

  console.log('4. negative cases on the return leg');
  let r = await complete({ provider: 'google', token: idToken, tx }, null);
  let t = await r.text();
  check('no cookie (different browser) -> no code, asks to retry', r.status !== 302 && t.includes('same browser'), `status ${r.status}`);
  r = await complete({ provider: 'google', token: idToken, tx }, '__Host-fc_authtx=' + 'A'.repeat(43));
  check('wrong cookie -> no code', r.status !== 302, `status ${r.status}`);
  const [h, pl, sig] = tx.split('.');
  const forged = JSON.parse(Buffer.from(pl, 'base64url').toString());
  forged.req.redirectUri = 'https://evil.example.com/steal';
  r = await complete({ provider: 'google', token: idToken, tx: `${h}.${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${sig}` }, cookie);
  check('tampered tx -> 400, no code', r.status === 400, `status ${r.status}`);
  // An expired tx, signed with the real derived key (backend JWT_SECRET = Worker FAVCIRCLES_JWT_SECRET)
  const key = crypto.createHmac('sha256', process.env.JWT_SECRET).update('favcircles-mcp/authorize-tx/v1').digest();
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const past = Math.floor(Date.now() / 1000) - 3600;
  const expHead = enc({ alg: 'HS256', typ: 'fc-authtx+jwt' });
  const expBody = enc({ ...forged, req: JSON.parse(Buffer.from(pl, 'base64url').toString()).req, n: nonce, iat: past - 1800, exp: past });
  const expired = `${expHead}.${expBody}.${crypto.createHmac('sha256', key).update(`${expHead}.${expBody}`).digest('base64url')}`;
  r = await complete({ provider: 'google', token: idToken, tx: expired }, cookie);
  t = await r.text();
  check('expired tx -> 400 "expired" restart page', r.status === 400 && t.includes('expired'), `status ${r.status}`);
  r = await complete({ provider: 'google', error: 'auth/user-cancelled', tx }, cookie);
  t = await r.text();
  check('cancelled -> login page with a cancelled message + retry', r.status === 401 && t.includes('was cancelled') && t.includes('Continue with Google'), `status ${r.status}`);
  r = await complete({ provider: 'google', token: 'not-a-real-token', tx }, cookie);
  check('garbage token -> no code', r.status !== 302, `status ${r.status}`);
  r = await complete({ provider: 'twitter', token: idToken, tx }, cookie);
  check('unknown provider -> rejected', r.status === 400, `status ${r.status}`);
  r = await fetch(`${BASE}/authorize`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ tx, idToken: 'not-a-real-token' }), redirect: 'manual',
  });
  check('inline POST with garbage idToken -> no code', r.status !== 302, `status ${r.status}`);

  console.log('4b. inline social POST (Facebook popup path) still works');
  r = await fetch(`${BASE}/authorize`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ tx, idToken }), redirect: 'manual',
  });
  check('inline idToken POST -> 302', r.status === 302 && (r.headers.get('location') || '').startsWith(redirectUri), `status ${r.status}`);

  console.log('4c. redirect return leg with the REAL Firebase ID token + matching cookie');
  const auth = await complete({ provider: 'google', token: idToken, tx }, cookie);
  const location = auth.headers.get('location') || '';
  check('302 redirect issued', auth.status === 302, `status ${auth.status}: ${(await auth.text()).slice(0, 150)}`);
  const redirect = location ? new URL(location) : null;
  const code = redirect?.searchParams.get('code');
  check('redirects to registered redirect_uri', location.startsWith(redirectUri), location.slice(0, 100));
  check('authorization code present', !!code);
  check('state echoed', redirect?.searchParams.get('state') === 'st123');

  console.log('5. exchange code at /token (PKCE)');
  const tok = await fetch(`${BASE}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, redirect_uri: redirectUri,
      client_id: client.client_id, code_verifier: verifier,
    }),
  });
  const tokens = await tok.json();
  check('access token issued', tok.status === 200 && !!tokens.access_token, JSON.stringify(tokens).slice(0, 150));

  console.log('6. call /mcp with the OAuth access token');
  let sessionId = null;
  let rpcId = 0;
  async function rpc(body) {
    const headers = {
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${tokens.access_token}`,
    };
    if (sessionId) headers['Mcp-Session-Id'] = sessionId;
    const res = await fetch(`${BASE}/mcp`, { method: 'POST', headers, body: JSON.stringify(body) });
    const sid = res.headers.get('mcp-session-id');
    if (sid) sessionId = sid;
    const text = await res.text();
    let message = null;
    if ((res.headers.get('content-type') || '').includes('event-stream')) {
      for (const line of text.split('\n')) if (line.startsWith('data:')) { try { message = JSON.parse(line.slice(5)); } catch {} }
    } else if (text) { try { message = JSON.parse(text); } catch {} }
    return { status: res.status, message };
  }
  const init = await rpc({ jsonrpc: '2.0', id: ++rpcId, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'social-e2e', version: '0' } } });
  check('initialize 200 with OAuth token', init.status === 200, `${init.status}`);
  await rpc({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
  const call = await rpc({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name: 'list_circles', arguments: {} } });
  const text = call.message?.result?.content?.[0]?.text || '';
  check('list_circles works', !call.message?.result?.isError && /circle/i.test(text), text.slice(0, 120));
  console.log('     preview: ' + text.split('\n')[0]);

  console.log(failures === 0 ? '\nSOCIAL OAUTH E2E PASSED' : `\nSOCIAL OAUTH E2E FAILED (${failures})`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error('social e2e error:', e.message); process.exit(1); });
