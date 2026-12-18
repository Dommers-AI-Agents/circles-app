// backend/utils/safeImageFetch.js — fetch a picture from an address a person
// typed, without letting that address reach anything inside our network.
// https only, default port, no redirects followed blindly, every address the
// name resolves to must be public, and the connection is made to the address
// that was checked (so a second DNS answer can't swap it).
const https = require('https');
const dns = require('dns').promises;
const net = require('net');
const { ServiceError } = require('./serviceError');

const MAX_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 10000;
const MAX_REDIRECTS = 3;

/** Whether an IP literal is a public internet address (not loopback, private, link-local, metadata, multicast…). */
function isPublicAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // carrier NAT
    if (a === 169 && b === 254) return false; // link-local, cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    // 192.0.0.0/24 (IETF) and 192.0.2.0/24 (documentation) only: the rest of
    // 192.0.x.x is public (WordPress.com sites are 192.0.78.x)
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    return true;
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return isPublicAddress(mapped[1]);
    if (v === '::' || v === '::1') return false;
    if (/^f[cd]/.test(v) || /^fe[89ab]/.test(v) || /^ff/.test(v)) return false; // unique-local, link-local, multicast
    if (v.startsWith('::ffff:') || v.startsWith('64:ff9b:')) return false;
    return true;
  }
  return false;
}

/** The checked target of a URL: { url, address, family }. Refuses anything that isn't a public https address. */
async function resolvePublic(target, { lookup = dns.lookup } = {}) {
  let url;
  try { url = new URL(String(target).trim()); } catch (e) { throw new ServiceError(400, 'bad_image_url', 'That isn’t a web address.'); }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) {
    throw new ServiceError(400, 'bad_image_url', 'The picture’s address must start with https://');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const found = net.isIP(host) ? [{ address: host, family: net.isIP(host) }]
    : await lookup(host, { all: true }).catch(() => { throw new ServiceError(400, 'image_not_found', 'That address could not be found.'); });
  if (!found.length || !found.every((a) => isPublicAddress(a.address))) {
    throw new ServiceError(400, 'bad_image_url', 'That address isn’t a public website.');
  }
  return { url, address: found[0].address, family: found[0].family };
}

const getOnce = ({ url, address, family }) => new Promise((resolve, reject) => {
  const req = https.get({
    host: url.hostname, servername: url.hostname, path: `${url.pathname}${url.search}`, port: 443,
    headers: { 'User-Agent': 'FavCircles-Image-Fetch/1.0', Accept: 'image/*' },
    // Connect to the address that was checked, whatever DNS says now
    lookup: (h, opts, cb) => (opts && opts.all ? cb(null, [{ address, family }]) : cb(null, address, family)),
    timeout: TIMEOUT_MS
  }, (res) => {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.resume();
      return resolve({ redirect: res.headers.location });
    }
    if (res.statusCode !== 200) { res.resume(); return reject(new ServiceError(400, 'image_not_found', `That address answered ${res.statusCode}, not a picture.`)); }
    if (!/^image\//i.test(String(res.headers['content-type'] || ''))) { res.resume(); return reject(new ServiceError(400, 'not_an_image', 'That address isn’t a picture.')); }
    const chunks = [];
    let size = 0;
    res.on('data', (c) => {
      size += c.length;
      if (size > MAX_BYTES) { req.destroy(); reject(new ServiceError(400, 'image_too_large', 'That picture is too large (up to 8 MB).')); } else chunks.push(c);
    });
    res.on('end', () => resolve({ body: Buffer.concat(chunks) }));
    res.on('error', reject);
  });
  req.on('timeout', () => { req.destroy(); reject(new ServiceError(400, 'image_timeout', 'That address took too long to answer.')); });
  req.on('error', (e) => reject(e instanceof ServiceError ? e : new ServiceError(400, 'image_not_found', 'That picture could not be fetched.')));
});

/** The bytes of the picture at `target`. Each redirect is checked like the first address. */
async function fetchPublicImage(target, deps = {}) {
  let next = target;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const checked = await resolvePublic(next, deps);
    const answer = await (deps.get || getOnce)(checked);
    if (answer.body) return answer.body;
    next = new URL(answer.redirect, checked.url).toString();
  }
  throw new ServiceError(400, 'image_not_found', 'That address redirects too many times.');
}

const headOnce = ({ url, address, family }, timeoutMs) => new Promise((resolve, reject) => {
  const req = https.request({
    method: 'HEAD', host: url.hostname, servername: url.hostname, path: `${url.pathname}${url.search}`, port: 443,
    headers: { 'User-Agent': 'FavCircles-Link-Check/1.0' },
    // Connect to the address that was checked, whatever DNS says now
    lookup: (h, opts, cb) => (opts && opts.all ? cb(null, [{ address, family }]) : cb(null, address, family)),
    timeout: timeoutMs
  }, (res) => { res.resume(); resolve({ status: res.statusCode, headers: res.headers }); });
  req.on('timeout', () => { req.destroy(); reject(new ServiceError(400, 'link_timeout', 'That address took too long to answer.')); });
  req.on('error', () => reject(new ServiceError(400, 'link_not_found', 'That address could not be reached.')));
  req.end();
});

/**
 * The response headers of a HEAD request to an address a person typed, by
 * the same rules as the picture fetch: https, a public address only, the
 * connection made to the address that was checked. Redirects are NOT
 * followed (the answer's own status and headers come back as they are).
 * @returns {Promise<{status: number, headers: object}>}
 */
async function headPublic(target, { timeoutMs = 5000, ...deps } = {}) {
  const checked = await resolvePublic(target, deps);
  return (deps.head || headOnce)(checked, timeoutMs);
}

module.exports = { isPublicAddress, resolvePublic, fetchPublicImage, headPublic, MAX_BYTES };
