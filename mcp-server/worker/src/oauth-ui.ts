/**
 * OAuth 2.1 authorization UI — the defaultHandler for workers-oauth-provider.
 *
 * Sign-in paths, all bridged to existing FavCircles auth (we never
 * store credentials; the library enforces PKCE + exact redirect_uri matching):
 *   - Email/password  -> backend POST /auth/login
 *   - Create account  -> backend POST /auth/register (Wes, 2026-11-22: "create me
 *                        an account" from ChatGPT/Claude/Grok). Same endpoint and
 *                        rules as the app's email sign-up: onboarding, welcome
 *                        email, "already exists → sign in" (409).
 *   - Apple           -> Sign in with Apple JS (popup) -> Apple ID token
 *                        -> backend POST /auth/firebase. Shown only once
 *                        APPLE_SERVICES_ID is set: it needs a Services ID in the
 *                        Apple Developer portal with mcp.favcircles.com as a
 *                        domain, and that id in the backend's APPLE_AUDIENCES.
 *   - Google          -> full-page redirect (NO popup) to the Firebase sign-in
 *                        page on circles-app-83b67.firebaseapp.com
 *                        (mcp-server/firebase-signin/) -> signInWithRedirect ->
 *                        Firebase ID token -> back to /authorize/social/return
 *                        -> POST /authorize/social/complete -> backend POST
 *                        /auth/firebase (same account as iOS, keyed by Firebase uid)
 *   - Facebook        -> FB access token -> backend POST /auth/firebase (Graph
 *                        API path, same fb_<id> account as iOS). Popup (FB JS
 *                        SDK) unless FACEBOOK_LOGIN_MODE=redirect, which sends
 *                        the whole page to facebook.com and back to
 *                        /authorize/social/return.
 *
 * Why no popups (2026-12-02): ChatGPT's iOS sign-in sheet (an
 * ASWebAuthenticationSession) can't open a second window, so Firebase's
 * signInWithPopup failed with auth/popup-blocked. The Google page lives on
 * firebaseapp.com because that is the only Google redirect URI registered for
 * the project's web client, and running signInWithRedirect on the same origin
 * as Firebase's /__/auth/handler keeps its storage first-party (Firebase's
 * "redirect best practices"; Safari partitions cross-site storage).
 *
 * The MCP OAuth request travels as a signed, expiring, browser-bound tx (see
 * auth-tx.ts), never as an editable form field.
 */

import type { AuthRequest, ClientInfo, OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { DEFAULT_API_BASE } from "./backend";
import {
  AuthTx, TX_COOKIE, TxError, isNonce, logAuth, newNonce, readCookie, sameNonce, signTx, txCookie, verifyTx,
} from "./auth-tx";

interface Env {
  OAUTH_PROVIDER: OAuthHelpers;
  FAVCIRCLES_API?: string;
  FIREBASE_WEB_API_KEY?: string; // public client key (ships in app bundles); wrangler secret to keep it out of the repo
  APPLE_SERVICES_ID?: string; // Sign in with Apple for the web (a Services ID); the Apple button is hidden without it
  FAVCIRCLES_JWT_SECRET: string; // tx signing key is derived from it (auth-tx.ts)
  FACEBOOK_LOGIN_MODE?: string; // "redirect" once mcp.favcircles.com/authorize/social/return is a Valid OAuth Redirect URI in the Facebook app; otherwise popup
  MCP_CONNECT_KEY?: string; // shared with the backend: redeems a code from the FavCircles app (2026-12-15); unset = no code box
}

const FIREBASE_AUTH_DOMAIN = "circles-app-83b67.firebaseapp.com";
const FIREBASE_PROJECT_ID = "circles-app-83b67";
const FACEBOOK_APP_ID = "971348948407685";
/** The popup-free Google page (mcp-server/firebase-signin), same origin as Firebase's /__/auth/handler. */
const GOOGLE_SIGNIN_PAGE = `https://${FIREBASE_AUTH_DOMAIN}/mcp-signin.html`;
const SOCIAL_RETURN_PATH = "/authorize/social/return";

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

type SignupState = { open: boolean; name?: string; email?: string; zipcode?: string };

/**
 * Render the sign-in page for a pending request. Every render signs a fresh tx
 * bound to this browser's nonce cookie (reused when present, so two open tabs
 * keep working) and (re)sets that cookie.
 */
async function renderLogin(request: Request, oauthReq: AuthRequest, client: ClientInfo | null, env: Env,
  error?: string, signup?: SignupState): Promise<Response> {
  const existing = readCookie(request, TX_COOKIE);
  const nonce = isNonce(existing) ? existing : newNonce();
  const tx = await signTx({ req: oauthReq, nonce }, env.FAVCIRCLES_JWT_SECRET);
  const res = loginPage(tx, client, env, error, signup, oauthReq.redirectUri);
  res.headers.append("Set-Cookie", txCookie(nonce));
  return res;
}

function loginPage(tx: string, client: ClientInfo | null, env: Env, error?: string,
  signup?: SignupState, redirectUri?: string): Response {
  const clientName = esc(client?.clientName || "an MCP client");
  // Anyone can register a client under any name, so the page also says where
  // the approval is sent: a look-alike "Claude" shows its own address here
  let returnsTo = "";
  try { returnsTo = redirectUri ? new URL(redirectUri).host : ""; } catch { returnsTo = ""; }
  const firebaseKey = env.FIREBASE_WEB_API_KEY || "";
  const appleId = env.APPLE_SERVICES_ID || "";
  const s = signup || { open: false };
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect to FavCircles</title>
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f5f6f8;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center}
  .card{background:#fff;border-radius:16px;box-shadow:0 4px 24px rgba(0,0,0,.08);padding:40px;max-width:380px;width:100%;margin:16px}
  h1{font-size:22px;margin:0 0 4px;color:#1a1a2e}
  p.sub{color:#666;font-size:14px;margin:0 0 20px}
  label{display:block;font-size:13px;font-weight:600;color:#333;margin:14px 0 6px}
  input{width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid #d5d9e0;border-radius:8px;font-size:15px}
  button{width:100%;margin-top:22px;padding:12px;border:0;border-radius:8px;background:#4A90D9;color:#fff;font-size:16px;font-weight:600;cursor:pointer}
  .social{margin-top:0;display:flex;flex-direction:column;gap:10px}
  .social button{margin-top:0;display:flex;align-items:center;justify-content:center;gap:10px;font-size:15px}
  .g{background:#fff;color:#3c4043;border:1px solid #d5d9e0}
  .f{background:#1877F2}
  .divider{display:flex;align-items:center;gap:12px;color:#9aa0a8;font-size:12px;margin:20px 0 4px}
  .divider::before,.divider::after{content:"";flex:1;height:1px;background:#e4e7ec}
  .err{background:#fdecea;color:#b3261e;border-radius:8px;padding:10px 12px;font-size:13px;margin-bottom:6px}
  .note{color:#8a8f98;font-size:12px;margin-top:18px;text-align:center}
  .a{background:#000}
  .switch{margin-top:16px;text-align:center;font-size:14px;color:#555}
  .switch a{color:#4A90D9;font-weight:600;text-decoration:none;cursor:pointer}
  .hint{color:#8a8f98;font-size:12px;margin-top:6px}
  .codebox{background:#f0f6fd;border:1px solid #cfe2f6;border-radius:12px;padding:14px 14px 10px;margin:0 0 18px}
  .codebox label{margin:0 0 8px}
  .coderow{display:flex;gap:8px}
  .coderow input{flex:1;font-size:20px;letter-spacing:4px;text-transform:uppercase;font-weight:600}
  .coderow button{width:auto;margin-top:0;padding:0 16px}
  [hidden]{display:none!important}
</style></head><body>
<div class="card">
  <h1>Connect to FavCircles</h1>
  <p class="sub"><strong>${clientName}</strong> is requesting access to your circles and places.${returnsTo ? ` After you sign in you go back to <strong>${esc(returnsTo)}</strong>.` : ""}</p>
  ${error ? `<div class="err">${esc(error)}</div>` : ""}
  ${env.MCP_CONNECT_KEY ? `<form class="codebox" method="POST" action="/authorize">
    <input type="hidden" name="tx" value="${esc(tx)}">
    <label for="connectCode">Have a code from the FavCircles app?</label>
    <div class="coderow">
      <input id="connectCode" name="connectCode" type="text" inputmode="text" autocapitalize="characters" autocomplete="one-time-code" autocorrect="off" spellcheck="false" maxlength="8" placeholder="K7P2QX">
      <button type="submit">Use code</button>
    </div>
    <p class="hint">Paste the code the app copied for you. It works once, for 15 minutes.</p>
  </form>` : ""}
  <div class="social">
    ${appleId ? `<button type="button" class="a" onclick="appleSignIn()">
      <svg width="16" height="18" viewBox="0 0 17 20" fill="#fff"><path d="M14.1 10.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9-1.7 0-3.3 1-4.2 2.6-1.8 3.1-.5 7.7 1.3 10.2.8 1.2 1.8 2.6 3.1 2.5 1.3-.1 1.7-.8 3.3-.8 1.5 0 1.9.8 3.3.8 1.4 0 2.2-1.2 3-2.5 1-1.4 1.4-2.8 1.4-2.8 0-.1-2.4-1-2.4-4.1zM11.6 3c.7-.9 1.2-2 1-3.2-1 0-2.2.7-3 1.6-.6.7-1.2 1.9-1 3 1.1.1 2.3-.6 3-1.4z"/></svg>
      Continue with Apple
    </button>` : ""}
    <button type="button" class="g" onclick="googleSignIn()" id="googleBtn">
      <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.8 6.1C12.3 13.4 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z"/><path fill="#FBBC05" d="M10.4 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.8-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.8-6.1z"/><path fill="#34A853" d="M24 48c6.2 0 11.4-2 15.2-5.5l-7.5-5.8c-2 1.4-4.7 2.3-7.7 2.3-6.3 0-11.7-3.9-13.6-9.3l-7.8 6.1C6.5 42.6 14.6 48 24 48z"/></svg>
      Continue with Google
    </button>
    <button type="button" class="f" onclick="facebookSignIn()">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="#fff"><path d="M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.7 4.53-4.7 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.49 0-1.95.93-1.95 1.89v2.26h3.32l-.53 3.49h-2.79V24C19.61 23.1 24 18.1 24 12.07z"/></svg>
      Continue with Facebook
    </button>
  </div>
  <div class="divider" id="divider">${s.open ? "or create an account with email" : "or use email"}</div>
  <form id="authForm" method="POST" action="/authorize">
    <input type="hidden" name="tx" id="tx" value="${esc(tx)}">
    <input type="hidden" name="idToken" id="idToken" value="">
    <input type="hidden" name="mode" id="mode" value="${s.open ? "signup" : "signin"}">
    <div id="signupFields" ${s.open ? "" : "hidden"}>
      <label for="displayName">Your name</label>
      <input id="displayName" name="displayName" type="text" autocomplete="name" maxlength="50" value="${esc(s.name || "")}">
    </div>
    <label for="email">Email</label>
    <input id="email" name="email" type="email" autocomplete="username" value="${esc(s.email || "")}">
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="${s.open ? "new-password" : "current-password"}">
    <p class="hint" id="pwHint" ${s.open ? "" : "hidden"}>At least 8 characters, with an uppercase letter, a lowercase letter and a number.</p>
    <div id="zipField" ${s.open ? "" : "hidden"}>
      <label for="zipcode">ZIP code <span style="font-weight:400;color:#8a8f98">(optional, for places near you)</span></label>
      <input id="zipcode" name="zipcode" type="text" inputmode="numeric" autocomplete="postal-code" maxlength="10" value="${esc(s.zipcode || "")}">
    </div>
    <button type="submit" id="submitBtn">${s.open ? "Create account &amp; allow" : "Sign in &amp; allow"}</button>
  </form>
  <p class="switch" id="toSignup" ${s.open ? "hidden" : ""}>New to FavCircles? <a onclick="setMode(true)">Create an account</a></p>
  <p class="switch" id="toSignin" ${s.open ? "" : "hidden"}>Already have an account? <a onclick="setMode(false)">Sign in</a></p>
  <p class="note">Only your FavCircles data is shared. To disconnect, remove FavCircles in your assistant’s settings, or change your FavCircles password.</p>
</div>
<script src="https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js"></script>
<script src="https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js"></script>
<script>
  firebase.initializeApp({
    apiKey: ${JSON.stringify(firebaseKey)},
    authDomain: ${JSON.stringify(FIREBASE_AUTH_DOMAIN)},
    projectId: ${JSON.stringify(FIREBASE_PROJECT_ID)}
  });
  function submitWithToken(token) {
    document.getElementById('idToken').value = token;
    document.getElementById('email').removeAttribute('required');
    document.getElementById('password').removeAttribute('required');
    document.getElementById('authForm').submit();
  }
  function showErr(message) { alert(message); }
  function setMode(signup) {
    document.getElementById('mode').value = signup ? 'signup' : 'signin';
    ['signupFields', 'pwHint', 'zipField', 'toSignin'].forEach(function (id) { document.getElementById(id).hidden = !signup; });
    document.getElementById('toSignup').hidden = signup;
    document.getElementById('submitBtn').innerHTML = signup ? 'Create account &amp; allow' : 'Sign in &amp; allow';
    document.getElementById('divider').textContent = signup ? 'or create an account with email' : 'or use email';
    document.getElementById('password').setAttribute('autocomplete', signup ? 'new-password' : 'current-password');
    (signup ? document.getElementById('displayName') : document.getElementById('email')).focus();
  }
  // Sign in with Apple for the web: popup, then the Apple ID token goes to the
  // same /auth/firebase endpoint the iOS app uses (same Apple user id → same account).
  function appleSignIn() {
    if (typeof AppleID === 'undefined') { showErr('Sign in with Apple failed to load.'); return; }
    AppleID.auth.init({ clientId: ${JSON.stringify(appleId)}, scope: 'name email',
      redirectURI: location.origin + '/authorize', usePopup: true });
    AppleID.auth.signIn()
      .then(function (r) { submitWithToken(r.authorization.id_token); })
      .catch(function (e) { if (!e || e.error !== 'popup_closed_by_user') showErr('Sign in with Apple failed: ' + (e && e.error ? e.error : e)); });
  }
  // Google: the whole page goes to the Firebase sign-in page and comes back
  // to /authorize/social/return — no popup, so it works inside ChatGPT's and
  // other apps' sign-in sheets. The signed tx rides along.
  // Back from Google restores this page from the back-forward cache with the
  // button still disabled; re-enable it.
  window.addEventListener('pageshow', function (e) {
    var b = document.getElementById('googleBtn');
    if (e.persisted && b) { b.disabled = false; b.style.opacity = ''; }
  });
  function googleSignIn() {
    var btn = document.getElementById('googleBtn');
    if (btn) { btn.disabled = true; btn.style.opacity = '0.6'; }
    location.href = ${JSON.stringify(GOOGLE_SIGNIN_PAGE)} + '?start=google&tx=' + encodeURIComponent(document.getElementById('tx').value);
  }
  // Facebook uses its own JS SDK (NOT the Firebase provider) so the account
  // maps to the same fb_<id> user the iOS app creates.
  window.fbAsyncInit = function () {
    FB.init({ appId: ${JSON.stringify(FACEBOOK_APP_ID)}, cookie: false, xfbml: false, version: 'v21.0' });
  };
  function facebookSignIn() {
    if (${JSON.stringify(env.FACEBOOK_LOGIN_MODE === "redirect")}) {
      // Full-page redirect: facebook.com sends the token back to
      // /authorize/social/return in the URL fragment; this tab's
      // sessionStorage holds the tx and a state value to match.
      var bytes = new Uint8Array(16); crypto.getRandomValues(bytes);
      var state = Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
      sessionStorage.setItem('fc_fb_state', state);
      sessionStorage.setItem('fc_fb_tx', document.getElementById('tx').value);
      location.href = 'https://www.facebook.com/v21.0/dialog/oauth?' + new URLSearchParams({
        client_id: ${JSON.stringify(FACEBOOK_APP_ID)}, redirect_uri: location.origin + ${JSON.stringify(SOCIAL_RETURN_PATH)},
        response_type: 'token', scope: 'email,public_profile', state: state
      });
      return;
    }
    if (typeof FB === 'undefined') { showErr('Facebook SDK failed to load.'); return; }
    FB.login(function (response) {
      if (response.authResponse && response.authResponse.accessToken) {
        submitWithToken(response.authResponse.accessToken);
      } else {
        showErr('Facebook sign-in was cancelled.');
      }
    }, { scope: 'email,public_profile' });
  }
</script>
<script async defer src="https://connect.facebook.net/en_US/sdk.js"></script>
${appleId ? '<script src="https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js"></script>' : ""}
</body></html>`;
  return new Response(html, { status: error ? 401 : 200, headers: {
    "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
    "Content-Security-Policy": "frame-ancestors 'none'", "X-Frame-Options": "DENY" } });
}

async function handleAuthorizeGet(request: Request, env: Env): Promise<Response> {
  let oauthReq: AuthRequest;
  try {
    oauthReq = await env.OAUTH_PROVIDER.parseAuthRequest(request);
  } catch (e) {
    logAuth("authorize_rejected", { reason: "bad_request" });
    return new Response(`Invalid authorization request: ${e instanceof Error ? e.message : e}`, { status: 400 });
  }
  const client = await env.OAUTH_PROVIDER.lookupClient(oauthReq.clientId);
  if (!client) {
    logAuth("authorize_rejected", { reason: "unknown_client", client: oauthReq.clientId });
    return new Response("Unknown client_id.", { status: 400 });
  }
  // The library enforces exact redirect_uri matching at completeAuthorization,
  // but reject obviously-invalid requests before showing a login form.
  if (!client.redirectUris.includes(oauthReq.redirectUri)) {
    logAuth("authorize_rejected", { reason: "redirect_uri_not_registered", client: oauthReq.clientId });
    return new Response("redirect_uri is not registered for this client.", { status: 400 });
  }
  logAuth("page_shown", { client: oauthReq.clientId, clientName: client.clientName });
  return renderLogin(request, oauthReq, client, env);
}

/** A dead-end page: the pending request can't be resumed, so the user starts over from their app. */
function restartPage(message: string, status = 400): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect to FavCircles</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f5f6f8;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center}
.card{background:#fff;border-radius:16px;box-shadow:0 4px 24px rgba(0,0,0,.08);padding:32px;max-width:380px;margin:16px}h1{font-size:20px;margin:0 0 10px;color:#1a1a2e}p{color:#555;font-size:15px;line-height:1.45}</style>
</head><body><div class="card"><h1>Let's try that again</h1><p>${esc(message)}</p>
<p>Go back to the app you were connecting (ChatGPT, Claude, Muse…) and choose <strong>Connect</strong> again.</p></div></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

/** Verify a signed tx and re-check its client + redirect_uri (a client can be deleted mid-flow). */
async function loadTx(token: string, env: Env, step: string): Promise<{ tx: AuthTx; client: ClientInfo } | Response> {
  let tx: AuthTx;
  try {
    tx = await verifyTx(token, env.FAVCIRCLES_JWT_SECRET);
  } catch (e) {
    const reason = e instanceof TxError ? e.reason : "invalid";
    logAuth(`${step}_rejected`, { reason: `tx_${reason}` });
    return restartPage(reason === "expired"
      ? "This sign-in page was open too long and expired, so nothing was connected."
      : "This sign-in page is missing its connection details, so nothing was connected.");
  }
  const client = await env.OAUTH_PROVIDER.lookupClient(tx.req.clientId);
  if (!client || !client.redirectUris.includes(tx.req.redirectUri)) {
    logAuth(`${step}_rejected`, { reason: "client_or_redirect_invalid", client: tx.req.clientId });
    return restartPage("The app that started this connection is no longer registered with FavCircles.");
  }
  return { tx, client };
}

/** Issue the MCP authorization code for a signed-in FavCircles user and send the browser back to the client. */
async function completeFor(oauthReq: AuthRequest, login: any, env: Env, method: string): Promise<Response> {
  // Only the address the backend holds for this account. An address typed
  // into the form is not the account's: signing it into the token let an
  // account with no email act for whoever owns that address (audit 2026-12-17)
  const userEmail = login.user.email || undefined;
  const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
    request: oauthReq,
    userId: login.user._id,
    metadata: { email: userEmail },
    scope: oauthReq.scope,
    // authAt: when the person approved this connection (seconds). The backend
    // ends connections approved before a password change. scope: what the
    // tools may do (read-only connections can't call tools that change things)
    props: { userId: login.user._id, email: userEmail, authAt: Math.floor(Date.now() / 1000), scope: oauthReq.scope },
  });
  logAuth("authorized", { method, client: oauthReq.clientId, userId: login.user._id });
  return new Response(null, { status: 302, headers: { Location: redirectTo, "Cache-Control": "no-store" } });
}

/**
 * Who is signing in, for the backend's limits on wrong passwords and codes:
 * every call from here reaches it from Cloudflare's address, so without this
 * all connector users counted as one and a guesser hid among them. The
 * backend believes the address only with the key the two of us hold
 * (MCP_CONNECT_KEY, middleware/trustedClientIp); no key or no address = send
 * nothing, as before.
 */
function visitorHeaders(request: Request, env: Env): Record<string, string> {
  const ip = (request.headers.get("CF-Connecting-IP") || "").trim();
  return env.MCP_CONNECT_KEY && ip ? { "X-Fc-Mcp-Key": env.MCP_CONNECT_KEY, "X-Fc-Client-Ip": ip } : {};
}

async function postFirebaseLogin(idToken: string, request: Request, env: Env): Promise<{ res: Response; body: any }> {
  const apiBase = env.FAVCIRCLES_API || DEFAULT_API_BASE;
  const res = await fetch(`${apiBase}/auth/firebase`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...visitorHeaders(request, env) },
    body: JSON.stringify({ idToken }),
  });
  return { res, body: await res.json().catch(() => ({})) };
}

async function handleAuthorizePost(request: Request, env: Env): Promise<Response> {
  const form = await request.formData();
  const idToken = String(form.get("idToken") || "");
  const email = String(form.get("email") || "").trim().toLowerCase();
  const password = String(form.get("password") || "");
  const mode = String(form.get("mode") || "signin");
  const displayName = String(form.get("displayName") || "").trim();
  const zipcode = String(form.get("zipcode") || "").trim();

  const loaded = await loadTx(String(form.get("tx") || ""), env, "post");
  if (loaded instanceof Response) return loaded;
  const { tx: { req: oauthReq }, client } = loaded;
  const again = (message: string, signup?: SignupState) => renderLogin(request, oauthReq, client, env, message, signup);

  // A code from the FavCircles app (Manage Store → Set up with AI, 2026-12-15):
  // the backend trades it, once, for the account that made it
  const connectCode = String(form.get("connectCode") || "").trim();
  if (connectCode) {
    if (!env.MCP_CONNECT_KEY) return again("Codes aren't available right now. Sign in below instead.");
    const codeApi = env.FAVCIRCLES_API || DEFAULT_API_BASE;
    const codeRes = await fetch(`${codeApi}/mcp-connect/redeem`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Fc-Mcp-Key": env.MCP_CONNECT_KEY, ...visitorHeaders(request, env) },
      body: JSON.stringify({ code: connectCode }),
    });
    const codeLogin: any = await codeRes.json().catch(() => ({}));
    if (!codeRes.ok || !codeLogin?.success || !codeLogin?.user?._id) {
      logAuth("signin_failed", { method: "app_code", client: oauthReq.clientId, status: codeRes.status });
      return again(codeLogin?.message || "That code didn't work. Get a new one in the FavCircles app, or sign in below.");
    }
    return completeFor(oauthReq, codeLogin, env, "app_code");
  }

  // Bridge to existing FavCircles auth. A social token posted from this page
  // (the Facebook popup, or Apple) goes to /auth/firebase — the same endpoint
  // the iOS app uses, so accounts match exactly. Email/password goes to
  // /auth/login. Never stored.
  const apiBase = env.FAVCIRCLES_API || DEFAULT_API_BASE;
  let loginRes: Response;
  let login: any;
  const signupState = { open: true, name: displayName, email, zipcode };
  if (!idToken && mode === "signup") {
    // Same checks the API makes, so the page can say what's wrong before a round trip
    const problems: string[] = [];
    if (displayName.length < 2 || displayName.length > 50 || !/^[a-zA-Z0-9\s._-]+$/.test(displayName)) {
      problems.push("Your name needs 2–50 letters or numbers (spaces, dots, dashes and underscores are fine).");
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) problems.push("Enter a valid email address.");
    if (password.length < 8 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) {
      problems.push("The password needs at least 8 characters, with an uppercase letter, a lowercase letter and a number.");
    }
    if (zipcode && !/^\d{5}(-\d{4})?$/.test(zipcode)) problems.push("Enter a 5-digit ZIP code, or leave it empty.");
    if (problems.length) return again(problems.join(" "), signupState);
    loginRes = await fetch(`${apiBase}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...visitorHeaders(request, env) },
      body: JSON.stringify({ email, password, displayName, ...(zipcode ? { zipcode } : {}) }),
    });
    login = await loginRes.json().catch(() => ({}));
  } else if (idToken) {
    ({ res: loginRes, body: login } = await postFirebaseLogin(idToken, request, env));
  } else if (email && password) {
    loginRes = await fetch(`${apiBase}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...visitorHeaders(request, env) },
      body: JSON.stringify({ email, password }),
    });
    login = await loginRes.json().catch(() => ({}));
  } else {
    return again("Enter your email and password, or use Google/Facebook.");
  }

  const method = idToken ? "social_inline" : mode === "signup" ? "signup" : "password";
  if (!idToken && mode === "signup" && (!loginRes.ok || !login?.success || !login?.user?._id)) {
    logAuth("signin_failed", { method, client: oauthReq.clientId, status: loginRes.status });
    if (loginRes.status === 409) {
      return again("You already have a FavCircles account with this email. Sign in instead.", { open: false, email });
    }
    const details = Array.isArray(login?.rawErrors) ? [...new Set(login.rawErrors.map((e: any) => String(e?.msg || "")).filter(Boolean))].join(" ") : "";
    return again(details || login?.message || "The account couldn't be created. Please try again.", signupState);
  }
  if (!loginRes.ok || !login?.success || !login?.user?._id) {
    logAuth("signin_failed", { method, client: oauthReq.clientId, status: loginRes.status });
    const message = idToken
      ? login?.message || "Social sign-in could not be verified — please try again."
      : loginRes.status === 401
        ? "Invalid email or password. (If you signed up with Google or Facebook, use those buttons instead.)"
        : login?.message || "Sign-in failed — please try again.";
    return again(message);
  }
  return completeFor(oauthReq, login, env, method);
}

/**
 * Where Google (via the Firebase sign-in page) and Facebook (redirect mode)
 * land. The token is in the URL fragment, which never reaches a server or a
 * log; this page lifts it out, wipes it from the address bar, and POSTs it
 * same-origin to /authorize/social/complete.
 */
function socialReturnPage(): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connecting to FavCircles…</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f5f6f8;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;color:#555}</style>
</head><body><p id="msg">Connecting to FavCircles…</p>
<form id="f" method="POST" action="/authorize/social/complete">
<input type="hidden" name="provider" id="provider"><input type="hidden" name="token" id="token">
<input type="hidden" name="tx" id="tx"><input type="hidden" name="error" id="error">
</form>
<script>
(function () {
  var h = new URLSearchParams(location.hash.slice(1));
  var q = new URLSearchParams(location.search);
  history.replaceState(null, '', location.pathname);
  var provider = h.get('provider'), token = h.get('token') || '', tx = h.get('tx') || '', error = h.get('error') || '';
  if (!provider) {
    // Facebook's dialog: access_token in the fragment, or error/error_reason
    // in the query or fragment; state must match what this tab saved.
    provider = 'facebook';
    var saved = sessionStorage.getItem('fc_fb_state');
    tx = sessionStorage.getItem('fc_fb_tx') || '';
    sessionStorage.removeItem('fc_fb_state'); sessionStorage.removeItem('fc_fb_tx');
    var state = h.get('state') || q.get('state');
    token = h.get('access_token') || '';
    if (!saved || state !== saved) { token = ''; error = 'state_mismatch'; }
    else if (!token) error = h.get('error_reason') || q.get('error_reason') || h.get('error') || q.get('error') || 'cancelled';
  }
  if (!tx) {
    document.getElementById('msg').textContent = 'This sign-in lost its connection details. Go back to the app you were connecting and choose Connect again.';
    return;
  }
  document.getElementById('provider').value = provider;
  document.getElementById('token').value = token;
  document.getElementById('tx').value = tx;
  document.getElementById('error').value = error;
  document.getElementById('f').submit();
})();
</script></body></html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      // No form-action here: browsers apply it to the redirect after the POST
      // too, which would block the final hop to the client's redirect_uri.
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}

const PROVIDER_LABEL: Record<string, string> = { google: "Google", facebook: "Facebook" };

function socialErrorMessage(provider: string, code: string): string {
  const label = PROVIDER_LABEL[provider] || "Social";
  if (/cancel|closed|denied|user_denied/i.test(code)) {
    return `${label} sign-in was cancelled. Try again, or sign in with your email and password.`;
  }
  if (code === "state_mismatch") {
    return `${label} sign-in couldn't be matched to this page. Please try again.`;
  }
  return `${label} sign-in didn't finish (${code.slice(0, 60)}). Try again, or sign in with your email and password.`;
}

async function handleSocialComplete(request: Request, env: Env): Promise<Response> {
  const form = await request.formData();
  const provider = String(form.get("provider") || "");
  const token = String(form.get("token") || "");
  const error = String(form.get("error") || "");
  if (!PROVIDER_LABEL[provider]) {
    logAuth("social_rejected", { reason: "unknown_provider" });
    return restartPage("That sign-in method isn't supported here.");
  }

  const loaded = await loadTx(String(form.get("tx") || ""), env, "social");
  if (loaded instanceof Response) return loaded;
  const { tx, client } = loaded;
  const oauthReq = tx.req;

  // The browser finishing the sign-in must be the one that was shown the
  // consent page ("<client> is requesting access"). Without this, a link
  // straight to the Google step could connect someone's account to a client
  // they never saw.
  if (!sameNonce(readCookie(request, TX_COOKIE), tx.nonce)) {
    logAuth("social_rejected", { provider, reason: "browser_mismatch", client: oauthReq.clientId });
    return renderLogin(request, oauthReq, client, env,
      `For your security, ${PROVIDER_LABEL[provider]} sign-in has to finish in the same browser window it started in. Please try again here.`);
  }

  if (error || !token) {
    logAuth("social_failed", { provider, reason: (error || "no_token").slice(0, 60), client: oauthReq.clientId });
    return renderLogin(request, oauthReq, client, env, socialErrorMessage(provider, error || "no_token"));
  }

  const { res, body: login } = await postFirebaseLogin(token, request, env);
  if (!res.ok || !login?.success || !login?.user?._id) {
    logAuth("social_failed", { provider, reason: "backend_rejected", status: res.status, client: oauthReq.clientId });
    return renderLogin(request, oauthReq, client, env,
      login?.message && res.status !== 401
        ? login.message
        : `${PROVIDER_LABEL[provider]} sign-in couldn't be verified. Please try again, or sign in with your email and password.`);
  }
  return completeFor(oauthReq, login, env, provider);
}

export const authDefaultHandler = {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/authorize" && request.method === "GET") return handleAuthorizeGet(request, env);
    if (url.pathname === "/authorize" && request.method === "POST") return handleAuthorizePost(request, env);
    if (url.pathname === SOCIAL_RETURN_PATH && request.method === "GET") return socialReturnPage();
    if (url.pathname === "/authorize/social/complete" && request.method === "POST") return handleSocialComplete(request, env);
    return Response.json({ error: "not_found" }, { status: 404 });
  },
};
