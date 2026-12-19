/* FavCircles web visitor tracker (Wes, 2026-12-07: "build an in-house tracker").
 *
 * One small script on every web page we serve: favcircles.com, the share and
 * landing pages on api.favcircles.com, the web app (my.favcircles.com) and
 * every store's own site (<slug>.favcircles.com). It reports to our own
 * server (POST <script's origin>/public/t), never to a third party.
 *
 * What it sends: page views (with referrer, UTM tags, device and screen),
 * clicks on links and buttons (App Store, sign up, outbound, data-track), and
 * when the page is left, the time it was actually looked at and how far it was
 * scrolled. No cookies: an anonymous random visitor id lives in localStorage,
 * a session id in sessionStorage (new after 30 idle minutes). Links between
 * our own hosts carry the two ids (_fcv/_fcs) so one visit across
 * favcircles.com → my.favcircles.com stays one visit.
 *
 * Opt out (for us, while testing): open any page with ?fc_track=off. Back on
 * with ?fc_track=on.
 */
(function () {
  'use strict';
  if (window.__fcTrack) return;
  var script = document.currentScript;
  var origin;
  try { origin = new URL(script && script.src ? script.src : '/', location.href).origin; } catch (e) { return; }
  var ENDPOINT = origin + '/public/t';
  var OUR_HOST = /(^|\.)favcircles\.com$/i;
  var IDLE_MS = 30 * 60 * 1000;
  // The web app (config/webAppHost) and its old address keep no page titles
  var PRIVATE = location.hostname === 'my.favcircles.com' || location.hostname === 'app.favcircles.com';

  function store(kind) { try { return window[kind]; } catch (e) { return null; } }
  var ls = store('localStorage');
  var ss = store('sessionStorage');
  function get(s, k) { try { return s ? s.getItem(k) : null; } catch (e) { return null; } }
  function set(s, k, v) { try { if (s) s.setItem(k, v); } catch (e) {} }
  function rid() {
    var a = '';
    var c = window.crypto;
    if (c && c.getRandomValues) {
      var b = new Uint8Array(12);
      c.getRandomValues(b);
      for (var i = 0; i < b.length; i++) a += ('0' + b[i].toString(16)).slice(-2);
      return a;
    }
    return (Date.now().toString(36) + Math.random().toString(36).slice(2, 14));
  }

  var params;
  try { params = new URLSearchParams(location.search); } catch (e) { params = null; }
  var p = function (k) { return params ? params.get(k) : null; };

  // Our own opt-out switch
  if (p('fc_track') === 'off') set(ls, 'fc_track_off', '1');
  if (p('fc_track') === 'on') { try { ls && ls.removeItem('fc_track_off'); } catch (e) {} }
  if (get(ls, 'fc_track_off') === '1') return;
  // Robots and headless browsers (our own screenshots too) stay out
  if (navigator.webdriver || /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit/i.test(navigator.userAgent || '')) return;

  window.__fcTrack = true;

  // Visitor and session ids (carried across our hosts by _fcv/_fcs)
  var ID = /^[a-z0-9]{8,32}$/;
  var vid = p('_fcv');
  if (vid && ID.test(vid)) set(ls, 'fc_vid', vid);
  vid = get(ls, 'fc_vid');
  if (!vid) { vid = rid(); set(ls, 'fc_vid', vid); }
  var carried = p('_fcs');
  var now = Date.now();
  var sid = get(ss, 'fc_sid');
  var last = Number(get(ss, 'fc_last') || 0);
  if (carried && ID.test(carried)) sid = carried;
  else if (!sid || now - last > IDLE_MS) sid = rid();
  set(ss, 'fc_sid', sid);
  set(ss, 'fc_last', String(now));
  if (!get(ls, 'fc_first')) set(ls, 'fc_first', new Date().toISOString());

  // Take our carry params back out of the address bar
  if (params && (params.has('_fcv') || params.has('_fcs')) && history.replaceState) {
    params.delete('_fcv');
    params.delete('_fcs');
    var qs = params.toString();
    try { history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + location.hash); } catch (e) {}
  }

  function send(body) {
    body.vid = vid;
    body.sid = sid;
    set(ss, 'fc_last', String(Date.now()));
    var data = JSON.stringify(body);
    try {
      // text/plain: a "simple" request, no CORS preflight
      if (navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, data)) return;
    } catch (e) {}
    try { fetch(ENDPOINT, { method: 'POST', body: data, keepalive: true, mode: 'no-cors', credentials: 'omit' }); } catch (e) {}
  }

  // One page view at a time: its id, when it was seen, how long it was looked at
  var pv = null;
  var shownAt = 0;
  var activeMs = 0;
  var maxScroll = 0;
  var leftSent = false;
  var pageUrl = '';

  function scrollPct() {
    var d = document.documentElement;
    var b = document.body || d;
    var full = Math.max(d.scrollHeight, b.scrollHeight) - window.innerHeight;
    if (full <= 0) return 100;
    return Math.min(100, Math.round(((window.scrollY || d.scrollTop || 0) / full) * 100));
  }
  function onScroll() { var s = scrollPct(); if (s > maxScroll) maxScroll = s; }

  function utm() {
    var o = {};
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'ref', 'src', 'fbclid', 'gclid'].forEach(function (k) {
      var v = p(k);
      if (v) o[k] = v.slice(0, 120);
    });
    return o;
  }

  var lastPath = null;
  function view(referrer) {
    if (pv) leave();
    try { params = new URLSearchParams(location.search); } catch (e) {}
    pv = rid();
    shownAt = Date.now();
    activeMs = 0;
    maxScroll = scrollPct();
    leftSent = false;
    lastPath = location.pathname + location.search;
    pageUrl = location.href.slice(0, 600);
    send({
      t: 'view', pv: pv,
      url: location.href.slice(0, 600),
      title: PRIVATE ? '' : (document.title || '').slice(0, 160),
      ref: (referrer || '').slice(0, 600),
      q: utm(),
      lang: (navigator.language || '').slice(0, 20),
      sw: screen.width, sh: screen.height, vw: window.innerWidth,
      tz: (function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return ''; } })(),
      first: get(ls, 'fc_first')
    });
  }

  function leave() {
    if (!pv || leftSent) return;
    if (shownAt) activeMs += Date.now() - shownAt;
    shownAt = 0;
    leftSent = true;
    send({ t: 'leave', pv: pv, url: pageUrl, ms: Math.min(activeMs, 6 * 3600 * 1000), scroll: maxScroll });
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') leave();
    else if (pv) { shownAt = Date.now(); leftSent = false; }
  });
  window.addEventListener('pagehide', leave);
  window.addEventListener('scroll', onScroll, { passive: true });

  // Clicks: every link, and buttons (their words, or data-track)
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('a,button,[data-track],input[type=submit]') : null;
    if (!el) return;
    var href = el.tagName === 'A' ? (el.getAttribute('href') || '') : '';
    var abs = '';
    if (href) { try { abs = new URL(href, location.href).href; } catch (e2) { abs = href; } }
    var chosen = el.getAttribute('data-track');
    // The signed-in web app shows people's own things: only labels a page chose
    var label = chosen || (PRIVATE ? '' : (el.getAttribute('aria-label') || (el.innerText || el.value || el.title || '').replace(/\s+/g, ' ').trim()));
    if (!label && !PRIVATE && el.querySelector) {
      var img = el.querySelector('img[alt]');
      if (img) label = img.getAttribute('alt');
    }
    send({ t: 'click', pv: pv, url: location.href.slice(0, 600), href: abs.slice(0, 600), label: (label || '').slice(0, 100), dt: chosen ? 1 : 0, tag: el.tagName.toLowerCase() });

    // Carry the visit to our other hosts
    if (el.tagName === 'A' && abs) {
      try {
        var u = new URL(abs);
        if (u.host !== location.host && OUR_HOST.test(u.hostname) && /^https?:$/.test(u.protocol)) {
          u.searchParams.set('_fcv', vid);
          u.searchParams.set('_fcs', sid);
          el.setAttribute('href', u.href);
        }
      } catch (e3) {}
    }
  }, true);

  // The web app changes pages without loading them
  function routed() {
    var now2 = location.pathname + location.search;
    if (now2 === lastPath) return;
    var prev = location.origin + lastPath;
    view(prev);
  }
  ['pushState', 'replaceState'].forEach(function (name) {
    var orig = history[name];
    if (!orig) return;
    history[name] = function () {
      var r = orig.apply(this, arguments);
      try { setTimeout(routed, 0); } catch (e) {}
      return r;
    };
  });
  window.addEventListener('popstate', routed);

  // Pages can mark their own moments: window.fcTrack('signup_started', { plan: 'free' })
  window.fcTrack = function (name, data) {
    send({ t: 'click', pv: pv, url: location.href.slice(0, 600), href: '', label: String(name || '').slice(0, 100), tag: 'event', data: data && typeof data === 'object' ? data : undefined });
  };

  view(document.referrer);
})();
