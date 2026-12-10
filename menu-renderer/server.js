// menu-renderer/server.js — POST /render { url } → { url, title, text, links }
//
// Online-ordering sites (Square Online, Toast, Clover…) build their menu in
// the browser, so the backend's plain fetch sees no dishes (Wes, 2026-12-10:
// finderscoffee.square.site). This private Cloud Run service opens the page in
// headless Chromium and hands back its visible text; the backend's menu
// reader does the rest. Cloud Run IAM decides who may call it (the backend's
// service account only); guard.js decides what the browser may reach.
// One page at a time (concurrency 1), a hard time limit, images/fonts/media
// never downloaded, and nothing kept between requests.
const http = require('http');
const { chromium } = require('playwright');
const { orderingPage, requestGuard } = require('./guard');

const PORT = process.env.PORT || 8080;
const PAGE_TIMEOUT_MS = 25000;
const TOTAL_TIMEOUT_MS = 45000;
const MAX_TEXT = 60000;
const MAX_LINKS = 300;
const MAX_BODY = 4096;

let browserPromise = null;
const browser = () => {
  if (!browserPromise) {
    browserPromise = chromium.launch({ args: ['--disable-dev-shm-usage'] }).catch((e) => { browserPromise = null; throw e; });
  }
  return browserPromise;
};

async function render(target) {
  const context = await (await browser()).newContext({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 FavCircles-Menu-Reader',
    viewport: { width: 1280, height: 2000 },
    serviceWorkers: 'block',
    acceptDownloads: false
  });
  try {
    const allowed = requestGuard();
    await context.route('**/*', async (route) => {
      const req = route.request();
      if (['image', 'media', 'font'].includes(req.resourceType())) return route.abort();
      return (await allowed(req.url())) ? route.continue() : route.abort('blockedbyclient');
    });
    // Menus don't need live sockets, and the route guard doesn't see them
    await context.routeWebSocket(/.*/, (ws) => ws.close());
    const page = await context.newPage();
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout: PAGE_TIMEOUT_MS });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    // Lazy sections load as you scroll
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, 2500);
      await page.waitForTimeout(400);
    }
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
    const out = await page.evaluate(({ maxText, maxLinks }) => ({
      title: document.title,
      text: (document.body ? document.body.innerText : '').slice(0, maxText),
      links: [...document.querySelectorAll('a[href]')].slice(0, maxLinks)
        .map((a) => ({ url: a.href, text: (a.innerText || '').trim().slice(0, 200) }))
    }), { maxText: MAX_TEXT, maxLinks: MAX_LINKS });
    return { url: page.url(), ...out };
  } finally {
    await context.close().catch(() => {});
  }
}

const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/healthz') return send(res, 200, { ok: true });
  if (req.method !== 'POST' || req.url !== '/render') return send(res, 404, { error: 'not_found' });
  let body = '';
  req.on('data', (c) => { body += c; if (body.length > MAX_BODY) req.destroy(); });
  req.on('end', async () => {
    let target;
    try { target = orderingPage(JSON.parse(body).url); } catch (e) { target = null; }
    if (!target) return send(res, 400, { error: 'not_an_ordering_page' });
    const timer = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), TOTAL_TIMEOUT_MS));
    try {
      send(res, 200, await Promise.race([render(target), timer]));
    } catch (e) {
      console.warn('render failed', target, e.message);
      send(res, 502, { error: e.message === 'timeout' ? 'timeout' : 'render_failed' });
    }
  });
});

server.listen(PORT, () => console.log(`menu-renderer on ${PORT}`));
