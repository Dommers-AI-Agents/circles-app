// THE session-token mint — every auth path (social, register, login, refresh,
// passkey, account merge) signs the same {uid, email} payload the same way.
// Lives in services/ so controllers never import it from another controller.
const jwt = require('jsonwebtoken');

// JWT lifetime in seconds, parsed from JWT_EXPIRE (e.g. "30d", "12h", "3600").
// Returned to clients as expiresIn so they don't have to guess token lifetime.
function getTokenExpiresInSeconds() {
  const value = process.env.JWT_EXPIRE || '30d';
  const match = String(value).trim().match(/^(\d+)\s*([smhd]?)$/i);
  if (!match) return 30 * 24 * 60 * 60;
  const amount = parseInt(match[1], 10);
  const unitSeconds = { '': 1, s: 1, m: 60, h: 3600, d: 86400 }[match[2].toLowerCase()];
  return amount * unitSeconds;
}

function mintSessionToken(uid, email) {
  return jwt.sign({ uid, email }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRE });
}

// Whether a token's uid is one of this account's own keys: the account's id,
// or an id a sign-in provider gave it (linkedProviders). A token whose uid
// has no account of its own may fall back to the account holding its email
// ONLY when this holds. Without it, a token for an account that was since
// deleted became a session for whoever next signed up with that email
// (security audit 2026-12-17).
function tokenMatchesAccount(tokenUid, docId, userData = {}) {
  if (!tokenUid || !docId) return false;
  const { normalizeUserId } = require('./idService');
  const forms = (id) => [String(id), String(normalizeUserId(String(id)) || '')].filter(Boolean);
  const wanted = new Set(forms(tokenUid));
  const own = [docId, ...Object.values(userData.linkedProviders || {})]
    .filter((id) => typeof id === 'string' && id);
  return own.some((id) => forms(id).some((form) => wanted.has(form)));
}

// A session is void when it was made before the account's cut-off.
// sessionsValidAfter: someone proved they own the email of an account made
// without proof. Connector tokens (the AI assistant Worker signs a new one
// per call, `src: 'mcp'`) are dated by when the person approved the
// connection (`gat`), and also end at connectorsValidAfter (a password
// change), so "change your password to disconnect" is true.
const CONNECTOR_RULE_STARTED = Math.floor(Date.parse('2026-12-18T00:00:00Z') / 1000);
function sessionRevoked(decoded = {}, userData = {}) {
  const sessionCut = Number(userData.sessionsValidAfter) || 0;
  if (decoded.src === 'mcp') {
    const cut = Math.max(sessionCut, Number(userData.connectorsValidAfter) || 0);
    // A connection approved before the date was recorded counts as approved
    // when this rule began, so an old cut-off doesn't end it but a new one does
    return cut > 0 && (Number(decoded.gat) || CONNECTOR_RULE_STARTED) < Math.floor(cut / 1000);
  }
  return sessionCut > 0 && Number(decoded.iat || 0) < Math.floor(sessionCut / 1000);
}

module.exports = { mintSessionToken, getTokenExpiresInSeconds, tokenMatchesAccount, sessionRevoked };
