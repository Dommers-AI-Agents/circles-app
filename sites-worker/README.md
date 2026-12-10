# favcircles-sites

`<slug>.favcircles.com` is a store's own website. Cloud Run cannot answer a
wildcard host, so this Cloudflare Worker does and passes each request to the
backend (`backend/middleware/storeSiteHost.js`), which serves the same page as
`order.favcircles.com/<slug>`.

- Deploy: `npx wrangler deploy` (uses `CLOUDFLARE_API_TOKEN`).
- Secret: `npx wrangler secret put SITE_PROXY_KEY` with the value of
  `SITE_PROXY_KEY` in `backend/.env`. The backend ignores the Worker's headers
  without it.
- DNS: one proxied wildcard record (`AAAA * 100::`). Named records keep
  winning over it.
- Main address switch: `STORE_SITE_HOSTS=1` in `backend/.env` makes the store
  address the one owners are given and search engines are told. Unset, that is
  `order.favcircles.com/<slug>`. Both always work.
- `mcp.favcircles.com/*` has a route with no Worker (added through the API,
  2026-12-04) so the AI connector's traffic skips this Worker; without it the
  wildcard route ran first and passed it on, counting every request twice.
- Turn it all off: delete the wildcard DNS record (and the route).

## A store's own domain (2026-12-10)

`www.salsbakery.com` can be a store's website too. Cloudflare for SaaS
("custom hostnames", SSL/TLS → Custom Hostnames on the favcircles.com zone)
issues each domain's certificate; the `*/*` route brings its traffic to this
Worker; the backend (`services/storeSiteDomains`, switch `STORE_SITE_DOMAINS=1`)
says which store it is.

- Once: enable Custom Hostnames on the zone and set the fallback origin to
  `sites.favcircles.com` (a proxied `AAAA 100::` record).
- Per store: `node backend/scripts/store-domain.js add <slug> <domain>`; the
  owner adds `CNAME <www> → sites.favcircles.com`; then `... status <domain>`
  and `... live <domain>`. The script prints each step.
- A bare domain (`salsbakery.com`) cannot be a CNAME at most DNS hosts, and
  Cloudflare's answer for that (apex proxying) is Enterprise only. Use `www`
  and have the owner forward the bare domain to it at their registrar.

### The `*/*` route and `wrangler deploy`

`wrangler deploy` refuses the `*/*` route ("You cannot use a wildcard host without
Cloudflare for SaaS", code 10022) even though Cloudflare for SaaS is on. The route was
added through the zone's route list instead:

    POST /zones/<zone id>/workers/routes  {"pattern":"*/*","script":"favcircles-sites"}

After a deploy, list the zone's routes and add it again the same way if it is missing.
