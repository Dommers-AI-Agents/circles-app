// backend/middleware/trustedClientIp.js
//
// Whose address a request really comes from. Two of our own Workers call this
// server on a visitor's behalf, so `req.ip` is Cloudflare's address for every
// one of their visitors:
//   - the sites Worker (middleware/storeSiteHost sets req.siteClientIp);
//   - the AI connector's sign-in page (mcp-server/worker), which posts to
//     /auth/login, /auth/register, /auth/firebase and /mcp-connect/redeem.
//     Counted by `req.ip`, every connector user shared one sign-in allowance
//     and a password guesser hid behind it (security review 2026-12-18).
//
// The connector sends the visitor's address in X-Fc-Client-Ip together with
// the key only it and this server hold (X-Fc-Mcp-Key = MCP_CONNECT_KEY). With
// the right key and a real IP the address is believed; a wrong or missing
// key, no key configured, or a value that is not an IP means the header is
// ignored, never an error.
//
// `clientIp(req)` is the ONE accessor: rate-limit keys, per-address caps and
// the security watchdog should all ask it. It works the address out on first
// use, so nothing has to be mounted ahead of the limiters.
const net = require('net');
const { safeEqual } = require('../utils/safeEqual');

const header = (req, name) => {
  const value = req && req.headers && req.headers[name];
  return typeof value === 'string' ? value : '';
};

/** Whether `given` is the connector Worker's shared key. No key configured = never. */
function connectorKeyOk(given, key = process.env.MCP_CONNECT_KEY) {
  return !!key && safeEqual(String(given || ''), String(key));
}

/**
 * The visitor's address as the connector Worker reports it, or null. Sets
 * `req.connectorClientIp` (null when there is none) so it is worked out once.
 */
function connectorClientIp(req) {
  if (!req) return null;
  if (req.connectorClientIp !== undefined) return req.connectorClientIp;
  let ip = null;
  if (connectorKeyOk(header(req, 'x-fc-mcp-key'))) {
    const claimed = header(req, 'x-fc-client-ip').trim();
    if (net.isIP(claimed)) ip = claimed;
  }
  req.connectorClientIp = ip;
  return ip;
}

/** The visitor's address: what one of our Workers vouched for, else the connection's. */
function clientIp(req) {
  if (!req) return '';
  return connectorClientIp(req) || req.siteClientIp || req.ip || '';
}

/** As middleware, for anything that wants `req.connectorClientIp` set up front. */
function trustedClientIp(req, res, next) {
  connectorClientIp(req);
  next();
}

module.exports = { clientIp, connectorClientIp, connectorKeyOk, trustedClientIp };
