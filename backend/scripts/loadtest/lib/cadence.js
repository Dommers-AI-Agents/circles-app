// backend/scripts/loadtest/lib/cadence.js
//
// What an open phone asks the server, and when. Pure: the generator supplies
// the clock and the randomness.
//
// The timing rules are the app's own, copied from
// ios/Circles-iOS-UIKit/Logic/RealtimePolicy.swift (keep the two in step):
// one live-updates stream per open app; with a healthy stream the unread
// message check is a 60 s safety net and the bell a 5 min one; without a
// stream they are 20 s (the server's setting) and 30 s, and the stream is
// retried at 10 s doubling to 200 s, each spread from half to one and a half.
// The launch burst and the screen mix come from a week of production request
// logs (2026-12): about 17 requests in the first 10 s (median; p90 43).

const clamp01 = (x) => Math.min(Math.max(x, 0), 1);

/** Seconds to wait before stream reconnect attempt `attempt` (1 = first after a drop). */
function reconnectDelay(attempt, random) {
  const step = Math.max(1, Math.min(attempt, 6));
  const base = Math.min(10 * Math.pow(2, step - 1), 200);
  return base * (0.5 + clamp01(random));
}

const LONGEST_RETRY_AFTER = 900;

/**
 * After the stream failed. `status`: the HTTP answer when the server refused
 * it, null when the connection dropped.
 * @returns {{ wait: number } | { waitForNewToken: true }}
 */
function streamRetry({ status = null, retryAfter = null, attempt, random }) {
  if (status === 401 || status === 403) return { waitForNewToken: true };
  const backoff = reconnectDelay(attempt, random);
  if ((status === 429 || status === 503) && retryAfter > 0) {
    const asked = Math.min(retryAfter, LONGEST_RETRY_AFTER) * (1 + 0.5 * clamp01(random));
    return { wait: Math.max(backoff, asked) };
  }
  return { wait: backoff };
}

const HEALTHY_RESET_SECONDS = 60;

/** The attempt number for the reconnect after a stream ended. `healthyFor`: seconds it delivered, null if never. */
function nextReconnectAttempt(previous, healthyFor) {
  if (healthyFor !== null && healthyFor !== undefined && healthyFor >= HEALTHY_RESET_SECONDS) return 1;
  return Math.max(0, previous) + 1;
}

/** Seconds before reconnecting after the server ended the stream on purpose (`stream_end`). */
const resumeDelay = (random) => 0.5 + 2.5 * clamp01(random);

/** Seconds between unread-message checks. `config` is the `realtime` part of GET /api/config/client. */
function messagePollInterval({ streamHealthy, messagesTabActive = false, config = null }) {
  if (streamHealthy) {
    const quiet = Math.max(15, (config && config.messagePollSeconds) || 60);
    return messagesTabActive ? Math.min(20, quiet) : quiet;
  }
  const noStream = Math.max(5, (config && config.messagePollSecondsNoStream) || 10);
  return messagesTabActive ? Math.min(5, noStream) : noStream;
}

/** Seconds between checks of the bell's unread count. */
const bellPollInterval = (streamHealthy) => (streamHealthy ? 300 : 30);

/** The server's switch (missing = on). Off: no stream, polling only. */
const streamEnabled = (config) => !(config && config.stream === false);

// --- the launch burst -----------------------------------------------------------
// `name` is the label results are grouped under (ids removed, so one screen
// is one row). `at` is seconds after launch. The first group is what every
// launch does; the app then fills the home screen.
const LAUNCH_CORE = [
  { at: 0.0, name: 'GET /api/config/client', method: 'GET', path: '/api/config/client', auth: false, keep: 'config' },
  { at: 0.1, name: 'GET /api/users/me', method: 'GET', path: '/api/users/me' },
  { at: 0.3, name: 'GET /api/circles', method: 'GET', path: '/api/circles', keep: 'circles' },
  { at: 0.3, name: 'GET /api/connections', method: 'GET', path: '/api/connections', keep: 'connections' },
  { at: 0.4, name: 'GET /api/messages/unread-count', method: 'GET', path: '/api/messages/unread-count' },
  { at: 0.4, name: 'GET /api/notifications/unread-count', method: 'GET', path: '/api/notifications/unread-count' },
  { at: 0.6, name: 'GET /api/network/activities', method: 'GET', path: '/api/network/activities?limit=20' },
  { at: 0.8, name: 'GET /api/network/places/viewport', method: 'GET', viewport: true },
  { at: 1.0, name: 'GET /api/messages/conversations', method: 'GET', path: '/api/messages/conversations', keep: 'conversations' },
  { at: 1.2, name: 'POST /api/places/batch', method: 'POST', batch: true },
  { at: 1.5, name: 'GET /api/videos/reels/feed', method: 'GET', path: '/api/videos/reels/feed?limit=10' },
  { at: 2.0, name: 'GET /api/home/prompt', method: 'GET', path: '/api/home/prompt' },
  { at: 2.5, name: 'GET /api/notifications', method: 'GET', path: '/api/notifications?limit=20' }
];
const LAUNCH_MEDIAN = 17;

/**
 * How many requests this launch makes in its first 10 s: median 17, p90 near
 * 43 (log-normal, sigma 0.72), never fewer than the core. The extra ones are
 * screens (the person tapped something straight away, or the app restored one).
 */
function launchSize(random1, random2) {
  const z = Math.sqrt(-2 * Math.log(Math.max(random1, 1e-12))) * Math.cos(2 * Math.PI * random2);
  return Math.max(LAUNCH_CORE.length, Math.min(120, Math.round(LAUNCH_MEDIAN * Math.exp(0.72 * z))));
}

// --- screens ----------------------------------------------------------------------
// What a person opens while the app is on screen, by weight. `needs` is what
// the launch must have learned for the screen to exist for this person.
// GET /api/connections/:id is deliberately absent: it answers 500 for every
// caller today (the handler reads a parameter the route does not define), and
// would bury real 5xx under a known one. README, "Known gaps".
const SCREENS = [
  { weight: 30, name: 'GET /api/circles/:id/places', needs: 'circles', path: (ids, pick) => `/api/circles/${pick(ids.circles)}/places` },
  { weight: 20, name: 'GET /api/places/:id', needs: 'places', path: (ids, pick) => `/api/places/${pick(ids.places)}` },
  { weight: 12, name: 'GET /api/users/:id', needs: 'people', path: (ids, pick) => `/api/users/${pick(ids.people)}` },
  { weight: 10, name: 'GET /api/messages/conversations/:id/messages', needs: 'conversations', path: (ids, pick) => `/api/messages/conversations/${pick(ids.conversations)}/messages?limit=50` },
  { weight: 10, name: 'GET /api/network/places/viewport', needs: null, viewport: true },
  { weight: 8, name: 'GET /api/network/activities', needs: null, path: () => '/api/network/activities?limit=20' },
  { weight: 6, name: 'GET /api/videos/user/:id', needs: 'people', path: (ids, pick) => `/api/videos/user/${pick(ids.people)}` },
  { weight: 4, name: 'GET /api/notifications', needs: null, path: () => '/api/notifications?limit=20' }
];
// Rare: things that change data. Each makes the server fan out (a bell row,
// an activity row, unread counts), which is the expensive part.
const WRITES = [
  { weight: 60, name: 'POST /api/messages/conversations/:id/messages', needs: 'conversations', method: 'POST', path: (ids, pick) => `/api/messages/conversations/${pick(ids.conversations)}/messages`, body: () => ({ type: 'text', content: 'On my way' }) },
  { weight: 40, name: 'POST /api/places/:id/like', needs: 'places', method: 'POST', path: (ids, pick) => `/api/places/${pick(ids.places)}/like`, body: () => ({}) }
];

/** One of `options` this person can do, by weight; null when they can do none. */
function pickAction(options, ids, random) {
  const possible = options.filter((o) => !o.needs || (ids[o.needs] && ids[o.needs].length > 0));
  const total = possible.reduce((n, o) => n + o.weight, 0);
  if (total === 0) return null;
  let roll = clamp01(random) * total;
  for (const option of possible) { roll -= option.weight; if (roll < 0) return option; }
  return possible[possible.length - 1];
}

/** The map request: around where this person is, at a zoom people use. */
function viewportPath({ lat, lng }, random) {
  const radius = [1500, 4000, 4000, 12000, 30000][Math.floor(clamp01(random) * 4.999)];
  return `/api/network/places/viewport?centerLat=${lat}&centerLng=${lng}&radiusM=${radius}&limit=200&lean=1`;
}

/** Seconds until an event that happens `perHour` times an hour on average (0 = never). */
function nextEventIn(perHour, random) {
  if (!(perHour > 0)) return Infinity;
  return -Math.log(1 - Math.min(clamp01(random), 0.999999)) * (3600 / perHour);
}

/**
 * The ids a later screen needs, out of what a launch request answered:
 * { circles: [...] }, { connections: [{ status, connectedUser: { id } }] },
 * { conversations: [...] }, { places: [...] } (the batch).
 */
function learnIds(kind, body) {
  const rows = body && Array.isArray(body[kind]) ? body[kind] : [];
  const ids = (list, cap) => list.map((row) => row && row.id).filter(Boolean).slice(0, cap);
  if (kind === 'circles') return { circles: ids(rows, 50) };
  if (kind === 'conversations') return { conversations: ids(rows, 30) };
  if (kind === 'places') return { places: ids(rows, 80) };
  if (kind === 'connections') {
    return { people: ids(rows.filter((c) => c && c.status === 'accepted').map((c) => c.connectedUser), 50) };
  }
  return {};
}

module.exports = {
  reconnectDelay, streamRetry, nextReconnectAttempt, resumeDelay, messagePollInterval, bellPollInterval, streamEnabled,
  HEALTHY_RESET_SECONDS, LONGEST_RETRY_AFTER,
  LAUNCH_CORE, LAUNCH_MEDIAN, launchSize, SCREENS, WRITES, pickAction, viewportPath, nextEventIn, learnIds
};
