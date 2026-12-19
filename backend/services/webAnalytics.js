// backend/services/webAnalytics.js
//
// Our own web visitor analytics (Wes, 2026-12-07: "build an in-house
// tracker"). public/t.js runs on every web page we serve (favcircles.com,
// the share/landing pages, the web app (my.favcircles.com), store sites) and posts page
// views, clicks and "left the page" beats to POST /public/t
// (routes/webTrackRoutes). Each one is one row in `webEvents`.
// The admin dashboard's "Web visitors" tab reads them through report().
//
// Anyone can post to it, so three things keep a flood from costing us
// (security review 2026-12-18):
//  * each address has a daily allowance shared by every server copy
//    (allowedToday, on services/dailyBudget), on top of the per-minute limit
//    each copy keeps in memory (routes/webTrackRoutes);
//  * each row carries `expiresAt` (RETENTION_DAYS after it was written), for
//    a Firestore TTL policy on webEvents.expiresAt to delete old rows;
//  * report() reads the newest REPORT_MAX_ROWS rows at most, and says so.
//
// Rows hold no IP address and no cookie: `vid` is a random id the browser
// keeps in localStorage, `sid` a per-tab session id. Everything above
// report() is pure and unit-tested.

const { getFirestore } = require('../config/firebase');

const COLLECTION = 'webEvents';
const DAY = 86400000;
const ID = /^[a-z0-9]{8,32}$/;
const TYPES = new Set(['view', 'click', 'leave']);
const OUR_HOST = /(^|\.)favcircles\.com$/i;
const { ALL_WEB_APP_HOSTS } = require('../config/webAppHost');
const WEB_APP_HOSTS = new Set(ALL_WEB_APP_HOSTS);
const PRIVATE_HOSTS = WEB_APP_HOSTS;
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|curl|wget|python|node-fetch|axios|go-http|java\/|okhttp|scrapy|phantom|selenium|puppeteer|playwright/i;

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const int = (v, max) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : null;
};
const dayKey = (d) => new Date(d).toISOString().slice(0, 10);

/** Extra hosts the tracker may report from (a store's own domain later). */
const extraHosts = () => new Set(String(process.env.WEB_TRACK_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean));

/** Pure: is this a host whose pages we count? */
function allowedHost(host, { production = process.env.NODE_ENV === 'production' } = {}) {
  const h = String(host || '').toLowerCase();
  if (!h) return false;
  if (OUR_HOST.test(h) || extraHosts().has(h)) return true;
  return !production && /^(localhost|127\.0\.0\.1)$/.test(h);
}

const isBot = (ua) => !ua || BOT.test(String(ua));

/** Pure: the kind of device, system and browser a user agent string names. */
function parseUserAgent(ua = '') {
  const s = String(ua);
  const ipad = /iPad/.test(s) || (/Macintosh/.test(s) && /Mobile\//.test(s));
  const os = /iPhone|iPod/.test(s) ? 'iOS' : ipad ? 'iPadOS' : /Android/.test(s) ? 'Android'
    : /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'macOS' : /CrOS/.test(s) ? 'ChromeOS'
      : /Linux/.test(s) ? 'Linux' : 'Other';
  const device = ipad || (/Android/.test(s) && !/Mobile/.test(s)) || /Tablet/.test(s) ? 'tablet'
    : /Mobi|iPhone|iPod|Android/.test(s) ? 'mobile' : 'desktop';
  const inApp = /Instagram/.test(s) ? 'Instagram app' : /FBAN|FBAV|FB_IAB/.test(s) ? 'Facebook app'
    : /LinkedInApp/.test(s) ? 'LinkedIn app' : /TikTok|BytedanceWebview|musical_ly/.test(s) ? 'TikTok app'
      : /Snapchat/.test(s) ? 'Snapchat app' : /GSA\//.test(s) ? 'Google app' : null;
  const browser = inApp || (/Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /SamsungBrowser/.test(s) ? 'Samsung Internet'
    : /Firefox|FxiOS/.test(s) ? 'Firefox' : /CriOS|Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'Other');
  return { device, os, browser };
}

const SOURCES = [
  [/(^|\.)google\./, 'Google'], [/(^|\.)bing\.com$/, 'Bing'], [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo'],
  [/(^|\.)yahoo\./, 'Yahoo'], [/(^|\.)instagram\.com$/, 'Instagram'], [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, 'Facebook'],
  [/(^|\.)(t\.co|twitter\.com|x\.com)$/, 'X'], [/(^|\.)(linkedin\.com|lnkd\.in)$/, 'LinkedIn'], [/(^|\.)tiktok\.com$/, 'TikTok'],
  [/(^|\.)reddit\.com$/, 'Reddit'], [/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube'], [/(^|\.)threads\.net$/, 'Threads'],
  [/(^|\.)(chatgpt\.com|openai\.com)$/, 'ChatGPT'], [/(^|\.)(claude\.ai|anthropic\.com)$/, 'Claude'], [/(^|\.)perplexity\.ai$/, 'Perplexity'],
  [/(^|\.)apple\.com$/, 'Apple'], [/(^|\.)(mail\.google\.com|outlook\.live\.com|mail\.yahoo\.com)$/, 'Email']
];

/** Pure: a friendly name for where a visit came from. */
function classifySource({ refHost = '', q = {}, host = '' } = {}) {
  const tagged = str(q.utm_source, 60).trim();
  if (tagged) return tagged.toLowerCase();
  if (q.gclid) return 'Google Ads';
  if (q.fbclid) return 'Facebook';
  const h = String(refHost || '').toLowerCase();
  if (h) {
    if (OUR_HOST.test(h) || h === String(host).toLowerCase()) return 'internal';
    for (const [re, name] of SOURCES) if (re.test(h)) return name;
    return h.replace(/^www\./, '');
  }
  if (q.ref || q.src) return 'Shared link';
  return 'Direct';
}

/** Pure: what a click was (App Store tap, the web app, a link out, …). */
function classifyClick(href = '', { host = '', tag = '' } = {}) {
  if (tag === 'event') return 'event';
  const h = String(href || '');
  if (!h) return 'button';
  if (/^itms-apps:|^itms-appss:/i.test(h)) return 'app_store';
  if (/^mailto:/i.test(h)) return 'email';
  if (/^tel:|^sms:/i.test(h)) return 'phone';
  let u;
  try { u = new URL(h); } catch (e) { return 'other'; }
  const uh = u.hostname.toLowerCase();
  if (/^(apps|itunes)\.apple\.com$|^testflight\.apple\.com$|^appclip\.apple\.com$/.test(uh)) return 'app_store';
  if (/^play\.google\.com$/.test(uh)) return 'play_store';
  if (WEB_APP_HOSTS.has(uh) && !WEB_APP_HOSTS.has(String(host).toLowerCase())) return 'web_app';
  if (uh === String(host).toLowerCase()) return 'internal';
  if (OUR_HOST.test(uh)) return 'our_site';
  return 'outbound';
}

// Query keys worth keeping (campaign tags); everything else in a query can
// be a token (order status, unsubscribe, signed links), so it never lands.
const KEEP_QUERY = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'ref', 'src'];
// Path segments that are someone's key, not a page: shown as a short hash so
// one event's page still groups, but the link can't be rebuilt from a row.
const SECRET_AFTER = /^\/(rsvp|postcard|app\/(event|club|run|workout|clip-card)|api\/widgets\/(events|clubs)\/invite|api\/widgets\/postcard\/share|calendar\/event)\/([^/]+)/;
const hash6 = (v) => require('crypto').createHash('sha256').update(String(v)).digest('hex').slice(0, 6);

/** Pure: a path with keys masked (`/rsvp/abc…` → `/rsvp/#1f2e3d`) and very long random segments hashed. */
function maskPath(path) {
  let p = String(path || '/');
  const m = SECRET_AFTER.exec(p);
  if (m) {
    const seg = m[m.length - 1];
    p = p.replace(`/${seg}`, `/#${hash6(seg)}`);
  }
  return p.split('/').map((seg) => (seg.length >= 32 && /^[A-Za-z0-9_.~-]+$/.test(seg) ? `#${hash6(seg)}` : seg)).join('/');
}

/** Pure: a URL's host, masked path and its campaign-tag query only. */
function splitUrl(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch (e) { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const kept = new URLSearchParams();
  for (const k of KEEP_QUERY) { const v = u.searchParams.get(k); if (v) kept.set(k, v.slice(0, 120)); }
  const qs = kept.toString();
  const path = maskPath(u.pathname.replace(/\/+$/, '') || '/').slice(0, 300);
  return { host: u.hostname.toLowerCase(), path, query: qs ? qs.slice(0, 300) : '' };
}

/** Pure: a clicked link as we store it: scheme + host + masked path, no query. */
function cleanHref(href) {
  const h = String(href || '');
  if (/^(mailto|tel|sms):/i.test(h)) return h.split(/[?]/)[0].slice(0, 120);
  if (/^itms-apps?s?:/i.test(h)) return h.split('?')[0].slice(0, 200);
  const parts = splitUrl(h);
  return parts ? `https://${parts.host}${parts.path}`.slice(0, 300) : '';
}

const cleanData = (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const out = {};
  for (const [k, v] of Object.entries(data).slice(0, 10)) {
    const key = String(k).replace(/[^\w-]/g, '').slice(0, 40);
    if (!key) continue;
    if (typeof v === 'string') out[key] = v.slice(0, 120);
    else if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
    else if (typeof v === 'boolean') out[key] = v;
  }
  return Object.keys(out).length ? out : null;
};

/**
 * Pure: the row to store for one beacon, or null to drop it (robot, not our
 * page, malformed). ctx: { ua, country, now, production }.
 */
function normalizeHit(raw, ctx = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const ua = String(ctx.ua || '');
  if (isBot(ua)) return null;
  const t = raw.t;
  if (!TYPES.has(t) || !ID.test(String(raw.vid)) || !ID.test(String(raw.sid))) return null;
  if (raw.pv != null && !ID.test(String(raw.pv))) return null;
  const page = splitUrl(raw.url);
  if (!page || !allowedHost(page.host, { production: ctx.production })) return null;

  const now = ctx.now || new Date();
  const row = { t, vid: raw.vid, sid: raw.sid, pv: raw.pv || null, host: page.host, path: page.path, at: now.toISOString() };
  if (page.query) row.query = page.query;
  Object.assign(row, parseUserAgent(ua));
  const country = str(ctx.country, 2).toUpperCase();
  if (/^[A-Z]{2}$/.test(country) && country !== 'XX') row.country = country;

  if (t === 'view') {
    const q = {};
    if (raw.q && typeof raw.q === 'object') {
      for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'ref', 'src', 'fbclid', 'gclid']) {
        const v = str(raw.q[k], 120);
        if (v) q[k] = k === 'fbclid' || k === 'gclid' ? '1' : v;
      }
    }
    const ref = splitUrl(raw.ref);
    // A page behind someone's key (an RSVP, a private invite) is titled with
    // their event's name: like the signed-in web app, it keeps no title
    row.title = PRIVATE_HOSTS.has(page.host) || page.path.includes('/#') ? '' : str(raw.title, 160);
    if (ref) { row.ref = `${ref.host}${ref.path}`.slice(0, 300); row.refHost = ref.host; }
    if (Object.keys(q).length) row.q = q;
    row.source = classifySource({ refHost: ref ? ref.host : '', q, host: page.host });
    row.lang = str(raw.lang, 20);
    row.tz = str(raw.tz, 60);
    const sw = int(raw.sw, 10000); const sh = int(raw.sh, 10000); const vw = int(raw.vw, 10000);
    if (sw && sh) row.screen = `${sw}x${sh}`;
    if (vw) row.vw = vw;
    const first = Date.parse(raw.first);
    if (Number.isFinite(first)) row.firstSeen = new Date(first).toISOString();
  } else if (t === 'click') {
    const tag = str(raw.tag, 12);
    const rawHref = str(raw.href, 600);
    row.kind = classifyClick(rawHref, { host: page.host, tag });
    row.href = cleanHref(rawHref);
    // The signed-in web app shows people's own messages, places and names:
    // there a tap keeps only a label the page chose (data-track / fcTrack)
    row.label = PRIVATE_HOSTS.has(page.host) && !raw.dt && tag !== 'event' ? '' : str(raw.label, 100).trim();
    if (row.kind !== 'event' && row.href) {
      try { row.hrefHost = new URL(row.href).hostname.toLowerCase(); } catch (e) {}
    }
    const data = cleanData(raw.data);
    if (data) row.data = data;
  } else {
    row.ms = int(raw.ms, 6 * 3600 * 1000) || 0;
    row.scroll = int(raw.scroll, 100) || 0;
  }
  return row;
}

// ---------------------------------------------------------------- report

const pageKey = (r) => `${r.host}${r.path === '/' ? '/' : r.path}`;
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const top = (map, n, sortBy = 'views') => [...map.values()].sort((a, b) => (b[sortBy] || 0) - (a[sortBy] || 0)).slice(0, n);
const hostGroup = (h) => (h === 'favcircles.com' || h === 'www.favcircles.com' ? 'favcircles.com'
  : WEB_APP_HOSTS.has(h) ? 'Web app' : h === 'api.favcircles.com' ? 'Share & landing pages'
    : h === 'order.favcircles.com' ? 'Ordering pages' : OUR_HOST.test(h) ? 'Store sites' : h);
const KIND_LABEL = {
  app_store: 'App Store', play_store: 'Play Store', web_app: 'Web app', outbound: 'Link out', our_site: 'Our other site',
  internal: 'Same site', email: 'Email', phone: 'Phone', button: 'Button', event: 'Event', other: 'Other'
};

/** Pure. rows: webEvents rows in the window. */
function summarize(rows, { now = new Date(), days = 30 } = {}) {
  const all = (rows || []).filter((r) => r && r.sid && r.vid);
  const views = all.filter((r) => r.t === 'view');
  const clicks = all.filter((r) => r.t === 'click');

  // Time on page: the longest "left" beat per page view
  const pvTime = new Map();
  const pvScroll = new Map();
  for (const r of all) {
    if (r.t !== 'leave' || !r.pv) continue;
    pvTime.set(r.pv, Math.max(pvTime.get(r.pv) || 0, r.ms || 0));
    pvScroll.set(r.pv, Math.max(pvScroll.get(r.pv) || 0, r.scroll || 0));
  }

  // Sessions
  const sessions = new Map();
  const ses = (sid) => sessions.get(sid) || sessions.set(sid, { sid, events: [] }).get(sid);
  for (const r of all) ses(r.sid).events.push(r);
  const sessionRows = [];
  for (const s of sessions.values()) {
    s.events.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    const sv = s.events.filter((e) => e.t === 'view');
    if (!sv.length) continue;
    const first = sv[0];
    const entry = sv.find((e) => e.source && e.source !== 'internal') || first;
    const ms = sv.reduce((sum, e) => sum + (pvTime.get(e.pv) || 0), 0);
    const sc = s.events.filter((e) => e.t === 'click');
    sessionRows.push({
      sid: s.sid, vid: first.vid, start: first.at, end: s.events[s.events.length - 1].at,
      source: entry.source && entry.source !== 'internal' ? entry.source : 'Direct',
      campaign: (entry.q && entry.q.utm_campaign) || null,
      landing: pageKey(first), device: first.device, os: first.os, browser: first.browser,
      country: first.country || null, tz: first.tz || null, lang: first.lang || null,
      returning: !!(first.firstSeen && first.firstSeen < dayKey(first.at)),
      views: sv.length, ms, appStore: sc.some((c) => c.kind === 'app_store'),
      steps: s.events.filter((e) => e.t !== 'leave').map((e) => (e.t === 'view'
        ? { t: 'view', page: pageKey(e), title: e.title || '', ms: pvTime.get(e.pv) || 0, scroll: pvScroll.get(e.pv) || 0, at: e.at }
        : { t: 'click', kind: e.kind, label: e.label || '', href: e.href || '', at: e.at }))
    });
  }

  const visitors = new Set(views.map((r) => r.vid));
  const appStoreVisitors = new Set(clicks.filter((c) => c.kind === 'app_store').map((c) => c.vid));
  const webAppVisitors = new Set(views.filter((r) => WEB_APP_HOSTS.has(r.host)).map((r) => r.vid));
  const bounces = sessionRows.filter((s) => s.views === 1 && s.ms < 10000).length;
  const sessionMs = sessionRows.map((s) => s.ms).filter((x) => x > 0);
  const totals = {
    visitors: visitors.size,
    newVisitors: new Set(sessionRows.filter((s) => !s.returning).map((s) => s.vid)).size,
    sessions: sessionRows.length,
    views: views.length,
    pagesPerSession: sessionRows.length ? Math.round((views.length / sessionRows.length) * 10) / 10 : null,
    medianSessionMs: median(sessionMs),
    bounceRate: sessionRows.length ? bounces / sessionRows.length : null,
    appStoreClicks: clicks.filter((c) => c.kind === 'app_store').length,
    appStoreVisitors: appStoreVisitors.size,
    appStoreRate: visitors.size ? appStoreVisitors.size / visitors.size : null,
    webAppVisitors: webAppVisitors.size
  };

  // Per day
  const byDay = [];
  const span = days === 'all' ? Math.max(1, Math.min(365, Math.ceil((now - new Date(views.reduce((m, r) => (r.at < m ? r.at : m), now.toISOString()))) / DAY) + 1)) : days;
  for (let i = span - 1; i >= 0; i--) byDay.push({ day: dayKey(now.getTime() - i * DAY), visitors: new Set(), views: 0, appStore: 0 });
  const dayIndex = new Map(byDay.map((d) => [d.day, d]));
  for (const r of views) { const d = dayIndex.get(r.at.slice(0, 10)); if (d) { d.views += 1; d.visitors.add(r.vid); } }
  for (const c of clicks) { if (c.kind !== 'app_store') continue; const d = dayIndex.get(c.at.slice(0, 10)); if (d) d.appStore += 1; }

  // Pages
  const pages = new Map();
  for (const r of views) {
    const k = pageKey(r);
    const p = pages.get(k) || pages.set(k, { page: k, title: r.title || '', views: 0, vids: new Set(), ms: [], scroll: [], entries: 0, appStore: 0 }).get(k);
    p.views += 1;
    p.vids.add(r.vid);
    if (r.title) p.title = r.title;
    if (pvTime.has(r.pv)) p.ms.push(pvTime.get(r.pv));
    if (pvScroll.has(r.pv)) p.scroll.push(pvScroll.get(r.pv));
  }
  for (const s of sessionRows) { const p = pages.get(s.landing); if (p) p.entries += 1; }
  for (const c of clicks) {
    if (c.kind !== 'app_store') continue;
    const p = pages.get(pageKey(c));
    if (p) p.appStore += 1;
  }

  // Sources, campaigns, hosts, devices, places
  const tally = (key, keyOf, extra) => {
    const m = new Map();
    for (const s of sessionRows) {
      const k = keyOf(s);
      if (k == null || k === '') continue;
      const row = m.get(k) || m.set(k, { [key]: k, sessions: 0, vids: new Set(), appStore: 0, ...(extra || {}) }).get(k);
      row.sessions += 1;
      row.vids.add(s.vid);
      if (s.appStore) row.appStore += 1;
    }
    return [...m.values()].sort((a, b) => b.sessions - a.sessions).map(({ vids, ...rest }) => ({ ...rest, visitors: vids.size }));
  };

  const hostMap = new Map();
  for (const r of views) {
    const g = hostGroup(r.host);
    const h = hostMap.get(g) || hostMap.set(g, { host: g, views: 0, vids: new Set() }).get(g);
    h.views += 1;
    h.vids.add(r.vid);
  }

  const clickMap = new Map();
  for (const c of clicks) {
    const target = c.kind === 'event' ? '' : (c.hrefHost && c.kind !== 'internal' ? c.hrefHost : (c.href || '').replace(/^https?:\/\/[^/]+/, '')).slice(0, 80);
    const k = `${c.kind}|${c.label}|${target}`;
    const row = clickMap.get(k) || clickMap.set(k, { kind: c.kind, kindLabel: KIND_LABEL[c.kind] || c.kind, label: c.label || '(no words)', target, clicks: 0, vids: new Set(), pages: new Set() }).get(k);
    row.clicks += 1;
    row.vids.add(c.vid);
    row.pages.add(pageKey(c));
  }

  return {
    days,
    totals,
    byDay: byDay.map((d) => ({ day: d.day, visitors: d.visitors.size, views: d.views, appStore: d.appStore })),
    pages: top(pages, 40).map((p) => ({ page: p.page, title: p.title, views: p.views, visitors: p.vids.size, entries: p.entries, medianMs: median(p.ms), medianScroll: median(p.scroll), appStore: p.appStore })),
    sources: tally('source', (s) => s.source).slice(0, 25),
    campaigns: tally('campaign', (s) => s.campaign).slice(0, 25),
    landings: tally('page', (s) => s.landing).slice(0, 20),
    hosts: [...hostMap.values()].sort((a, b) => b.views - a.views).map((h) => ({ host: h.host, views: h.views, visitors: h.vids.size })),
    devices: tally('device', (s) => s.device),
    systems: tally('os', (s) => s.os),
    browsers: tally('browser', (s) => s.browser).slice(0, 12),
    places: tally('place', (s) => s.country || (s.tz ? s.tz.replace(/_/g, ' ') : null)).slice(0, 20),
    clicks: [...clickMap.values()].sort((a, b) => b.clicks - a.clicks).slice(0, 40)
      .map(({ vids, pages: pg, ...rest }) => ({ ...rest, visitors: vids.size, pages: [...pg].slice(0, 3) })),
    recentSessions: sessionRows.sort((a, b) => (a.start < b.start ? 1 : -1)).slice(0, 60)
  };
}

// ---------------------------------------------------------------- I/O

// How long a row is kept once the TTL policy exists: past the report's
// longest span (365 days), so no report ever reads a half-pruned window
const RETENTION_DAYS = 400;

async function record(raw, ctx = {}, deps = {}) {
  const row = normalizeHit(raw, ctx);
  if (!row) return false;
  const db = deps.db || getFirestore();
  // A real Date: Firestore's TTL only reads timestamp fields
  await db.collection(COLLECTION).add({ ...row, expiresAt: new Date(Date.parse(row.at) + RETENTION_DAYS * DAY) });
  return true;
}

// ---- the daily allowance per address
//
// Spent from services/dailyBudget (one Firestore counter per address and
// day, shared by every server copy) in CHUNKs, so a visitor costs one small
// transaction per CHUNK beacons on a copy, not one per beacon. An address
// that has used the day up is remembered here until the day turns, so its
// further beacons cost nothing at all. A Firestore failure lets the beacon
// through (the bucket fails open): this guards cost, never a page.
const CHUNK = 25;
const ALLOWANCE_MAX_KEYS = 20000;
const allowance = { day: '', left: new Map(), blocked: new Set() };

/** The budget key of an address: hashed, so no address sits in a document id. Pure. */
const addressKey = (address) => `ip_${require('crypto').createHash('sha256').update(String(address || 'unknown')).digest('hex').slice(0, 24)}`;

/**
 * Whether one more beacon from `address` fits today's allowance.
 * `address` is the limiter's key for the visitor (an IPv4 address, or an
 * IPv6 network: express-rate-limit's ipKeyGenerator).
 */
async function allowedToday(address, deps = {}) {
  const budget = deps.dailyBudget || require('./dailyBudget');
  const now = deps.now ? deps.now() : new Date();
  const day = dayKey(now);
  if (allowance.day !== day || allowance.left.size > ALLOWANCE_MAX_KEYS) {
    allowance.day = day; allowance.left.clear(); allowance.blocked.clear();
  }
  const key = addressKey(address);
  if (allowance.blocked.has(key)) return false;
  const left = allowance.left.get(key) || 0;
  if (left > 0) { allowance.left.set(key, left - 1); return true; }
  // Counted as taken before the answer, so beacons arriving together don't each ask Firestore
  allowance.left.set(key, CHUNK - 1);
  const spent = await budget.consume('webTrack', key, CHUNK, { now });
  if (spent.allowed) return true;
  allowance.left.delete(key);
  if (allowance.blocked.size < ALLOWANCE_MAX_KEYS) allowance.blocked.add(key);
  console.warn(`🚫 web tracker: daily allowance used up for ${key} (${spent.used}/${spent.limit})`);
  return false;
}

const FIELDS = ['t', 'vid', 'sid', 'pv', 'host', 'path', 'title', 'source', 'q', 'device', 'os', 'browser', 'country', 'tz', 'lang',
  'firstSeen', 'kind', 'label', 'href', 'hrefHost', 'ms', 'scroll', 'at'];
const cache = new Map();
const CACHE_MS = 5 * 60 * 1000;
const REPORT_MAX_ROWS = 50000;
const reportMaxRows = () => {
  const fromEnv = parseInt(process.env.WEB_REPORT_MAX_ROWS, 10);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? Math.min(fromEnv, 200000) : REPORT_MAX_ROWS;
};

async function report({ days = 30, fresh = false } = {}, deps = {}) {
  const db = deps.db || getFirestore();
  const now = deps.now ? deps.now() : new Date();
  const span = days === 'all' ? 'all' : Math.max(1, Math.min(365, Number(days) || 30));
  const hit = cache.get(String(span));
  if (!fresh && !deps.db && hit && now - hit.at < CACHE_MS) return hit.value;
  let query = db.collection(COLLECTION);
  if (span !== 'all') query = query.where('at', '>=', `${dayKey(now.getTime() - (span - 1) * DAY)}T00:00:00.000Z`);
  // The newest rows only, up to a cap: the report used to load every row
  // ever written into memory, so a flood of rows could take the dashboard
  // (and the server copy answering it) down
  const maxRows = reportMaxRows();
  const snap = await query.orderBy('at', 'desc').limit(maxRows).select(...FIELDS).get();
  const truncated = snap.docs.length >= maxRows;
  const value = {
    ...summarize(snap.docs.map((d) => d.data()), { now, days: span }),
    loadedAt: now.toISOString(),
    rowsRead: snap.docs.length,
    maxRows,
    truncated,
    note: truncated ? `Showing the newest ${maxRows.toLocaleString('en-US')} events only: this period has more. Pick a shorter period to see all of it.` : null
  };
  if (!deps.db) cache.set(String(span), { at: now, value });
  return value;
}

module.exports = { maskPath, cleanHref, normalizeHit, parseUserAgent, classifySource, classifyClick, allowedHost, isBot, splitUrl, summarize, record, report, allowedToday, addressKey, COLLECTION, RETENTION_DAYS, REPORT_MAX_ROWS, CHUNK };
