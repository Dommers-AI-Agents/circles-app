// backend/utils/safeWebFetch.js — fetch a web page or file from an address a
// person typed (a store's menu page, its menu PDF), with the same guard as
// utils/safeImageFetch: https only (http is upgraded), default port, every
// address the name resolves to must be public, the connection goes to the
// address that was checked, and each redirect is checked again.
const https = require('https');
const dns = require('dns').promises;
const net = require('net');
const { ServiceError } = require('./serviceError');
const { isPublicAddress } = require('./safeImageFetch');

const TIMEOUT_MS = 12000;
const MAX_REDIRECTS = 4;
const fail = (code, message) => new ServiceError(400, code, message);

/** The checked target: { url, address, family }. */
async function resolvePublicPage(target, { lookup = dns.lookup } = {}) {
  let url;
  const raw = String(target || '').trim();
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`); } catch (e) { throw fail('bad_url', 'That isn’t a web address.'); }
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) {
    throw fail('bad_url', 'That isn’t a web address we can open.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const found = net.isIP(host) ? [{ address: host, family: net.isIP(host) }]
    : await lookup(host, { all: true }).catch(() => { throw fail('page_not_found', 'That website could not be found.'); });
  if (!found.length || !found.every((a) => isPublicAddress(a.address))) throw fail('bad_url', 'That address isn’t a public website.');
  return { url, address: found[0].address, family: found[0].family };
}

const getOnce = ({ url, address, family }, { accept, allowType, maxBytes }) => new Promise((resolve, reject) => {
  const req = https.get({
    host: url.hostname, servername: url.hostname, path: `${url.pathname}${url.search}`, port: 443,
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FavCircles-Menu-Reader/1.0; +https://favcircles.com)', Accept: accept },
    lookup: (h, opts, cb) => (opts && opts.all ? cb(null, [{ address, family }]) : cb(null, address, family)),
    timeout: TIMEOUT_MS
  }, (res) => {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return resolve({ redirect: res.headers.location }); }
    if (res.statusCode !== 200) { res.resume(); return reject(fail('page_not_found', `That page answered ${res.statusCode}.`)); }
    const type = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!allowType(type)) { res.resume(); return reject(fail('unsupported_page', 'That address isn’t a web page, PDF or picture.')); }
    const chunks = [];
    let size = 0;
    res.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) { req.destroy(); reject(fail('page_too_large', 'That page is too large to read.')); } else chunks.push(c);
    });
    res.on('end', () => resolve({ body: Buffer.concat(chunks), contentType: type }));
    res.on('error', reject);
  });
  req.on('timeout', () => { req.destroy(); reject(fail('page_timeout', 'That website took too long to answer.')); });
  req.on('error', (e) => reject(e instanceof ServiceError ? e : fail('page_not_found', 'That page could not be opened.')));
});

/**
 * The body at `target`: { body, contentType, url } with `url` the final
 * address after redirects. `allowType(contentType)` decides what's accepted.
 */
async function fetchPublic(target, { accept = '*/*', allowType = () => true, maxBytes = 5 * 1024 * 1024, lookup, get } = {}) {
  let next = target;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const checked = await resolvePublicPage(next, lookup ? { lookup } : {});
    const answer = await (get || getOnce)(checked, { accept, allowType, maxBytes });
    if (answer.body) return { body: answer.body, contentType: answer.contentType, url: checked.url.toString() };
    next = new URL(answer.redirect, checked.url).toString();
  }
  throw fail('page_not_found', 'That address redirects too many times.');
}

module.exports = { resolvePublicPage, fetchPublic };
