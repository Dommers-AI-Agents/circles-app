// favcircles-sites — <slug>.favcircles.com, and a store's own domain → the
// store's page on the backend.
// The backend decides everything (which store, what the page shows); this
// only carries the request across, saying which host was asked for and who
// the visitor is, signed with a key the backend checks.
const DOMAIN = 'favcircles.com';
const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])?$/;
// Hosts with their own records never arrive here; if one ever does (a record
// turned proxied), it goes on to its own origin untouched.
const OWN = new Set(['api', 'app', 'order', 'mail', 'mcp']);

export function storeLabel(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host.endsWith(`.${DOMAIN}`)) return null;
  const label = host.slice(0, -(DOMAIN.length + 1));
  return SLUG.test(label) && label.length >= 3 ? label : null;
}

/** A host outside favcircles.com: a store's own domain, pointed here by its owner. */
export function isStoreDomain(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host.includes('.') && host !== DOMAIN && !host.endsWith(`.${DOMAIN}`);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();
    if (host === `www.${DOMAIN}`) return Response.redirect(`https://${DOMAIN}${url.pathname}${url.search}`, 301);
    const label = host.endsWith(`.${DOMAIN}`) ? host.slice(0, -(DOMAIN.length + 1)) : null;
    if (host === DOMAIN || (label && OWN.has(label))) return fetch(request);
    // A host that isn't ours is a store's own domain (Cloudflare for SaaS
    // sends it here by the */* route). Which store it is, or that it is
    // nobody's, is the backend's to say (services/storeSiteDomains).
    const served = storeLabel(host) || isStoreDomain(host);
    if (url.protocol === 'http:' && served) return Response.redirect(`https://${host}${url.pathname}${url.search}`, 301);
    if (!served || !env.SITE_PROXY_KEY) {
      return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain', 'X-Robots-Tag': 'noindex' } });
    }
    const headers = new Headers(request.headers);
    headers.set('X-Fc-Site-Host', host);
    headers.set('X-Fc-Site-Key', env.SITE_PROXY_KEY);
    headers.set('X-Fc-Client-Ip', request.headers.get('CF-Connecting-IP') || '');
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    // redirect: manual — the backend's redirects (another store's address, a
    // changed address) are for the visitor's browser to follow
    return fetch(`${env.ORIGIN}${url.pathname}${url.search}`, {
      method: request.method, headers, body: hasBody ? request.body : undefined, redirect: 'manual'
    });
  }
};
