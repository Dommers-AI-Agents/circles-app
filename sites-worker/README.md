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
