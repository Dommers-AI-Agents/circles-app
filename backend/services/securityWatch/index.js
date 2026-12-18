// services/securityWatch/index.js
//
// The security watchdog (rules: ./rules.js). `note(kind, …)` is called where
// the server refuses something that only an attacker, or a hole, produces.
// It writes one row to `securityEvents` and, for an urgent kind, alerts the
// admin at once (services/adminAlerts, one an hour per kind). An hourly
// scheduled check (controllers/tasks/securityWatchController) alerts on
// bursts and sends the daily report.
//
// Never throws and never waits: a refused request must not get slower, and
// a flood of refusals must not become a flood of writes (per instance, each
// kind writes at most WRITES_PER_MINUTE rows a minute; the rest are counted
// onto the next row).
const { KINDS, isKnownKind } = require('./rules');
const { maskEmail } = require('../../utils/text');

const COLLECTION = 'securityEvents';
const KEEP_DAYS = 90;
const WRITES_PER_MINUTE = 20;

const windows = new Map(); // kind -> { minute, written, held }

const clip = (value, max = 300) => (value === undefined || value === null ? null : String(value).slice(0, max));

/** The row for an event. Pure (given `now`). Emails are masked; no tokens, no bodies. */
function buildRow(kind, { req = null, uid = null, email = null, ip = null, detail = null } = {}, now = Date.now()) {
  const row = {
    kind,
    at: new Date(now).toISOString(),
    // A Date, so a Firestore TTL policy on expiresAt can prune it
    expiresAt: new Date(now + KEEP_DAYS * 24 * 60 * 60 * 1000),
    urgent: KINDS[kind].urgent === true,
    uid: clip(uid || (req && req.user && req.user.uid), 128),
    email: email ? maskEmail(String(email)) : null,
    ip: clip(ip || (req && require('../../middleware/trustedClientIp').clientIp(req)), 64),
    path: req ? clip(String(req.originalUrl || req.url || '').split('?')[0], 200) : null,
    method: req ? clip(req.method, 10) : null,
    agent: req && req.headers ? clip(req.headers['user-agent'], 160) : null,
    count: 1
  };
  if (detail && typeof detail === 'object') {
    row.detail = {};
    for (const [key, value] of Object.entries(detail).slice(0, 12)) row.detail[clip(key, 40)] = clip(value, 400);
  }
  return row;
}

/**
 * Record a security event. Fire and forget.
 * @param {string} kind  a key of rules.KINDS
 * @param {{req?: object, uid?: string, email?: string, ip?: string, detail?: object}} what
 */
function note(kind, what = {}, deps = {}) {
  try {
    if (!isKnownKind(kind)) { console.error(`[security-watch] unknown kind ${kind}`); return; }
    const now = (deps.now || Date.now)();
    const row = buildRow(kind, what, now);
    console.warn(`[security-watch] ${kind} uid=${row.uid || '-'} ip=${row.ip || '-'} path=${row.path || '-'}`);

    const minute = Math.floor(now / 60000);
    let win = windows.get(kind);
    if (!win || win.minute !== minute) { win = { minute, written: 0, held: win ? win.held : 0 }; windows.set(kind, win); }
    if (win.written >= WRITES_PER_MINUTE) { win.held += 1; return; }
    win.written += 1;
    row.count = 1 + win.held;
    win.held = 0;

    const db = deps.db || require('../../config/firebase').getFirestore();
    Promise.resolve(db.collection(COLLECTION).add(row))
      .catch((error) => console.error(`[security-watch] could not record ${kind}: ${error.message}`));

    if (row.urgent) {
      const rule = KINDS[kind];
      const lines = [rule.meaning, '',
        row.uid ? `Account: ${row.uid}` : null, row.email ? `Email: ${row.email}` : null,
        row.ip ? `Address: ${row.ip}` : null, row.path ? `Request: ${row.method || ''} ${row.path}` : null,
        ...Object.entries(row.detail || {}).map(([key, value]) => `${key}: ${value}`)].filter((line) => line !== null);
      const alertAdmin = deps.alertAdmin || require('../adminAlerts').alertAdmin;
      Promise.resolve(alertAdmin({ key: `security_${kind}`, title: `Security: ${rule.label}`, body: lines.join('\n') })).catch(() => {});
    }
  } catch (error) {
    console.error(`[security-watch] note failed: ${error.message}`);
  }
}

/** Events since `sinceMs`, newest first (capped). */
async function eventsSince(db, sinceMs, { limit = 5000 } = {}) {
  const snap = await db.collection(COLLECTION)
    .where('at', '>=', new Date(sinceMs).toISOString())
    .orderBy('at', 'desc').limit(limit).get();
  return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}

module.exports = { note, buildRow, eventsSince, COLLECTION, KEEP_DAYS, WRITES_PER_MINUTE, _windows: windows };
