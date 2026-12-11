// backend/services/health/ouraClient.js — Oura's cloud API (OAuth2 + v2
// usercollection), for a How Are You parent's ring (Wes, 2026-12-11: "connect
// to the oura ring so my father's new ring data will be tracked").
//
// Facts from Oura's docs and OpenAPI 1.43 (read 2026-12-11):
// - authorize https://cloud.ouraring.com/oauth/authorize, token
//   https://api.ouraring.com/oauth/token; refresh tokens are SINGLE-USE
//   (each refresh returns a new pair; reusing one fails "Token Already Used"),
//   so the new pair must be saved before anything else happens.
// - scopes: email personal daily heartrate workout tag session spo2
// - a non-empty User-Agent is required (403 without one)
// - 5,000 requests per 5 minutes; unapproved apps are limited to 10 users.
// Credentials: OURA_CLIENT_ID / OURA_CLIENT_SECRET (Secret Manager in prod).

const AUTHORIZE_URL = 'https://cloud.ouraring.com/oauth/authorize';
const TOKEN_URL = 'https://api.ouraring.com/oauth/token';
const REVOKE_URL = 'https://api.ouraring.com/oauth/revoke';
const API = 'https://api.ouraring.com/v2/usercollection';
const SCOPES = ['daily', 'heartrate', 'spo2', 'personal'];
const USER_AGENT = 'FavCircles/1.0 (How Are You)';
const TIMEOUT_MS = 10000;

const PUBLIC_BASE = () => process.env.PUBLIC_API_BASE || 'https://api.favcircles.com';
const redirectUri = () => `${PUBLIC_BASE()}/api/oura/callback`;
const credentials = () => ({ id: process.env.OURA_CLIENT_ID || null, secret: process.env.OURA_CLIENT_SECRET || null });
const isConfigured = () => !!(credentials().id && credentials().secret);

class OuraError extends Error {
  constructor(message, { status = null, reconnect = false } = {}) {
    super(message);
    this.status = status;
    this.reconnect = reconnect;   // the person must sign in to Oura again
  }
}

function authorizeUrl(state) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: credentials().id,
    redirect_uri: redirectUri(),
    scope: SCOPES.join(' '),
    state
  });
  return `${AUTHORIZE_URL}?${params}`;
}

async function tokenRequest(body, { fetchImpl = fetch } = {}) {
  const { id, secret } = credentials();
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT },
    body: new URLSearchParams({ ...body, client_id: id, client_secret: secret }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    // invalid_grant = the refresh token was used, revoked or expired: sign in again
    throw new OuraError(`Oura token ${res.status} ${json.error || ''}`.trim(), { status: res.status, reconnect: res.status === 400 || res.status === 401 });
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token || null,
    expiresAt: new Date(Date.now() + (Number(json.expires_in) || 86400) * 1000).toISOString(),
    scope: json.scope || null
  };
}

const exchangeCode = (code, opts) => tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() }, opts);
const refresh = (refreshToken, opts) => tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken }, opts);

async function revoke(accessToken, { fetchImpl = fetch } = {}) {
  try {
    await fetchImpl(`${REVOKE_URL}?access_token=${encodeURIComponent(accessToken)}`, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch { /* disconnecting on our side is what matters */ }
}

/** Every page of one collection between two days (inclusive). */
async function collection(accessToken, name, { startDate, endDate, fetchImpl = fetch } = {}) {
  const rows = [];
  let next = null;
  for (let page = 0; page < 10; page++) {
    const params = new URLSearchParams({ start_date: startDate, end_date: endDate });
    if (next) params.set('next_token', next);
    const res = await fetchImpl(`${API}/${name}?${params}`, {
      headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (res.status === 401) throw new OuraError('Oura token expired', { status: 401 });
    // Scope not granted / membership lapsed: this collection is simply missing
    if (res.status === 403 || res.status === 404) return rows;
    if (!res.ok) throw new OuraError(`Oura ${name} ${res.status}`, { status: res.status });
    const json = await res.json();
    rows.push(...(Array.isArray(json.data) ? json.data : []));
    next = json.next_token || null;
    if (!next) break;
  }
  return rows;
}

module.exports = { authorizeUrl, exchangeCode, refresh, revoke, collection, isConfigured, redirectUri, OuraError, SCOPES };
