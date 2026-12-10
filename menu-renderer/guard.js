// menu-renderer/guard.js — what the browser may open. Pure where it can be.
//
// The page we're asked for must be an online-ordering builder (the same hosts
// as backend/services/scan/menuFromUrl.js BROWSER_BUILT_HOSTS). Every request
// the page then makes — scripts, data calls, redirects, frames — must be https
// to a name whose every address is public. That keeps a page's JavaScript away
// from the metadata server and anything private.
const dns = require('dns').promises;
const net = require('net');

const ORDERING_HOSTS = [/\.square\.site$/i, /(^|\.)squareup\.com$/i, /(^|\.)toasttab\.com$/i, /(^|\.)clover\.com$/i,
  /(^|\.)order\.online$/i, /(^|\.)chownow\.com$/i, /(^|\.)olo\.com$/i, /(^|\.)menufy\.com$/i];

function isPublicAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    return true;
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return isPublicAddress(mapped[1]);
    if (v === '::' || v === '::1') return false;
    if (/^f[cd]/.test(v) || /^fe[89ab]/.test(v) || /^ff/.test(v)) return false;
    if (v.startsWith('::ffff:') || v.startsWith('64:ff9b:')) return false;
    return true;
  }
  return false;
}

/** The page to open, or null: https, default port, no credentials, an ordering host. Pure. */
function orderingPage(raw) {
  let url;
  try { url = new URL(String(raw || '').trim()); } catch (e) { return null; }
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null;
  if (!ORDERING_HOSTS.some((re) => re.test(url.hostname))) return null;
  return url.toString();
}

/** A request check for one page load, caching each host's answer. */
function requestGuard({ lookup = dns.lookup } = {}) {
  const hosts = new Map();
  return async (raw) => {
    let url;
    try { url = new URL(raw); } catch (e) { return false; }
    if (url.protocol === 'data:' || url.protocol === 'blob:') return true;
    if (url.protocol !== 'https:' && url.protocol !== 'wss:') return false;
    if (url.username || url.password || (url.port && url.port !== '443')) return false;
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (host === 'localhost' || host.endsWith('.internal') || host.endsWith('.local')) return false;
    if (!hosts.has(host)) {
      hosts.set(host, (async () => {
        if (net.isIP(host)) return isPublicAddress(host);
        const found = await lookup(host, { all: true }).catch(() => []);
        return found.length > 0 && found.every((a) => isPublicAddress(a.address));
      })());
    }
    return hosts.get(host);
  };
}

module.exports = { isPublicAddress, orderingPage, requestGuard, ORDERING_HOSTS };
