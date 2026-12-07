const w = require('../webAnalytics');
const { withTrackerTag } = require('../../middleware/webTrackerTag');

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const IG = `${IPHONE} Instagram 350.0.0`;
const now = new Date('2026-12-07T15:00:00Z');
const ctx = { ua: IPHONE, now, production: true };
const base = { vid: 'aaaaaaaaaaaa', sid: 'ssssssssssss', pv: 'pppppppppppp' };

describe('normalizeHit', () => {
  test('a page view keeps page, source, UTM tags and device; strips carry params', () => {
    const row = w.normalizeHit({ ...base, t: 'view', url: 'https://favcircles.com/store-owners.html?utm_source=IG&utm_campaign=dec&_fcv=x&_fcs=y', ref: 'https://l.instagram.com/?u=1', title: 'For stores', q: { utm_source: 'IG', utm_campaign: 'dec' }, sw: 390, sh: 844, tz: 'America/New_York', lang: 'en-US' }, ctx);
    expect(row).toMatchObject({ t: 'view', host: 'favcircles.com', path: '/store-owners.html', query: 'utm_source=IG&utm_campaign=dec', source: 'ig', refHost: 'l.instagram.com', device: 'mobile', os: 'iOS', browser: 'Safari', screen: '390x844', tz: 'America/New_York', at: now.toISOString() });
    expect(row.q).toEqual({ utm_source: 'IG', utm_campaign: 'dec' });
  });

  test('drops robots, other sites and malformed ids', () => {
    const view = { ...base, t: 'view', url: 'https://favcircles.com/' };
    expect(w.normalizeHit(view, { ...ctx, ua: 'Googlebot/2.1' })).toBeNull();
    expect(w.normalizeHit(view, { ...ctx, ua: '' })).toBeNull();
    expect(w.normalizeHit({ ...view, url: 'https://evil.example/' }, ctx)).toBeNull();
    expect(w.normalizeHit({ ...view, url: 'https://favcircles.com.evil.example/' }, ctx)).toBeNull();
    expect(w.normalizeHit({ ...view, vid: 'NOT VALID' }, ctx)).toBeNull();
    expect(w.normalizeHit({ ...view, t: 'hack' }, ctx)).toBeNull();
    expect(w.normalizeHit({ ...view, url: 'http://localhost:3000/' }, ctx)).toBeNull();
    expect(w.normalizeHit({ ...view, url: 'http://localhost:3000/' }, { ...ctx, production: false })).not.toBeNull();
  });

  test('store sites and the web app count', () => {
    expect(w.normalizeHit({ ...base, t: 'view', url: 'https://caffeena.favcircles.com/' }, ctx).host).toBe('caffeena.favcircles.com');
    expect(w.normalizeHit({ ...base, t: 'view', url: 'https://app.favcircles.com/map' }, ctx).path).toBe('/map');
  });

  test('a click is classified; a leave keeps time and scroll, capped', () => {
    const click = w.normalizeHit({ ...base, t: 'click', url: 'https://favcircles.com/', href: 'https://apps.apple.com/app/id123', label: 'Download on the App Store' }, ctx);
    expect(click).toMatchObject({ kind: 'app_store', hrefHost: 'apps.apple.com', label: 'Download on the App Store' });
    const leave = w.normalizeHit({ ...base, t: 'leave', url: 'https://favcircles.com/', ms: 99e9, scroll: 140 }, ctx);
    expect(leave).toMatchObject({ ms: 6 * 3600 * 1000, scroll: 100 });
  });

  test('custom event data is cleaned', () => {
    const row = w.normalizeHit({ ...base, t: 'click', tag: 'event', url: 'https://favcircles.com/', label: 'signup', data: { plan: 'free', 'bad key!': 1, obj: { a: 1 } } }, ctx);
    expect(row.kind).toBe('event');
    expect(row.data).toEqual({ plan: 'free', badkey: 1 });
  });
});

describe('privacy', () => {
  test('only campaign tags survive in a query; keys in paths are hashed', () => {
    const row = w.normalizeHit({ ...base, t: 'view', url: 'https://api.favcircles.com/order/caffeena/status?token=SECRET123&utm_source=x' }, ctx);
    expect(row.query).toBe('utm_source=x');
    expect(JSON.stringify(row)).not.toContain('SECRET123');
    expect(w.maskPath('/rsvp/abcDEF123secret')).toMatch(/^\/rsvp\/#[0-9a-f]{6}$/);
    expect(w.maskPath('/app/event/tok123')).toMatch(/^\/app\/event\/#[0-9a-f]{6}$/);
    expect(w.maskPath('/app/event/tok123')).toBe(w.maskPath('/app/event/tok123'));
    expect(w.maskPath('/place/AbCdEfGhIjKlMnOpQrSt')).toBe('/place/AbCdEfGhIjKlMnOpQrSt');
    expect(w.maskPath(`/x/${'a'.repeat(40)}`)).toMatch(/^\/x\/#[0-9a-f]{6}$/);
  });
  test('clicked links lose their query', () => {
    const row = w.normalizeHit({ ...base, t: 'click', url: 'https://favcircles.com/', href: 'https://api.favcircles.com/api/email/unsubscribe?sig=SECRET', label: 'x' }, ctx);
    expect(row.href).toBe('https://api.favcircles.com/api/email/unsubscribe');
    expect(w.cleanHref('mailto:hi@favcircles.com?subject=hi')).toBe('mailto:hi@favcircles.com');
  });
  test('the signed-in web app keeps no page titles and only chosen labels', () => {
    const view = w.normalizeHit({ ...base, t: 'view', url: 'https://app.favcircles.com/messages/abc', title: 'Chat with Jane' }, ctx);
    expect(view.title).toBe('');
    const tap = w.normalizeHit({ ...base, t: 'click', url: 'https://app.favcircles.com/', label: 'Jane: see you at 7', href: '' }, ctx);
    expect(tap.label).toBe('');
    const chosen = w.normalizeHit({ ...base, t: 'click', url: 'https://app.favcircles.com/', label: 'add_place', dt: 1, href: '' }, ctx);
    expect(chosen.label).toBe('add_place');
  });
  test('keyed pages keep no title; ?t= (order and invite tokens) never lands', () => {
    const rsvp = w.normalizeHit({ ...base, t: 'view', url: 'https://api.favcircles.com/rsvp/guestKey123?t=abc', title: "Brittany's birthday" }, ctx);
    expect(rsvp.title).toBe('');
    expect(rsvp.query).toBeUndefined();
  });
});

describe('classifiers', () => {
  test('sources', () => {
    expect(w.classifySource({ refHost: 'www.google.com' })).toBe('Google');
    expect(w.classifySource({ refHost: 'l.instagram.com' })).toBe('Instagram');
    expect(w.classifySource({ refHost: 't.co' })).toBe('X');
    expect(w.classifySource({ refHost: 'app.favcircles.com', host: 'favcircles.com' })).toBe('internal');
    expect(w.classifySource({ refHost: 'www.somebakery.com' })).toBe('somebakery.com');
    expect(w.classifySource({ q: { fbclid: '1' } })).toBe('Facebook');
    expect(w.classifySource({ q: { ref: 'abc' } })).toBe('Shared link');
    expect(w.classifySource({})).toBe('Direct');
  });
  test('clicks', () => {
    expect(w.classifyClick('itms-apps://apps.apple.com/app/id1')).toBe('app_store');
    expect(w.classifyClick('https://app.favcircles.com/login', { host: 'favcircles.com' })).toBe('web_app');
    expect(w.classifyClick('https://favcircles.com/faq.html', { host: 'favcircles.com' })).toBe('internal');
    expect(w.classifyClick('https://api.favcircles.com/watch', { host: 'favcircles.com' })).toBe('our_site');
    expect(w.classifyClick('https://www.instagram.com/favcircles', { host: 'favcircles.com' })).toBe('outbound');
    expect(w.classifyClick('mailto:hi@favcircles.com')).toBe('email');
    expect(w.classifyClick('')).toBe('button');
  });
  test('user agents', () => {
    expect(w.parseUserAgent(MAC)).toEqual({ device: 'desktop', os: 'macOS', browser: 'Safari' });
    expect(w.parseUserAgent(IG).browser).toBe('Instagram app');
    expect(w.parseUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36')).toEqual({ device: 'mobile', os: 'Android', browser: 'Chrome' });
  });
});

describe('summarize', () => {
  const at = (min) => new Date(now.getTime() - 3600e3 + min * 60e3).toISOString();
  const rows = [
    // Visitor A: Instagram → home → store-owners → taps App Store
    { t: 'view', vid: 'A', sid: 'S1', pv: 'p1', host: 'favcircles.com', path: '/', source: 'Instagram', device: 'mobile', os: 'iOS', browser: 'Instagram app', tz: 'America/New_York', at: at(0) },
    { t: 'leave', vid: 'A', sid: 'S1', pv: 'p1', host: 'favcircles.com', path: '/', ms: 20000, scroll: 80, at: at(1) },
    { t: 'view', vid: 'A', sid: 'S1', pv: 'p2', host: 'favcircles.com', path: '/store-owners.html', source: 'internal', device: 'mobile', os: 'iOS', at: at(1) },
    { t: 'click', vid: 'A', sid: 'S1', pv: 'p2', host: 'favcircles.com', path: '/store-owners.html', kind: 'app_store', label: 'App Store', href: 'https://apps.apple.com/x', hrefHost: 'apps.apple.com', at: at(2) },
    { t: 'leave', vid: 'A', sid: 'S1', pv: 'p2', host: 'favcircles.com', path: '/store-owners.html', ms: 40000, scroll: 100, at: at(2) },
    // Visitor B: direct, one page, gone in 3 s
    { t: 'view', vid: 'B', sid: 'S2', pv: 'p3', host: 'favcircles.com', path: '/', source: 'Direct', device: 'desktop', os: 'macOS', country: 'US', at: at(10) },
    { t: 'leave', vid: 'B', sid: 'S2', pv: 'p3', host: 'favcircles.com', path: '/', ms: 3000, scroll: 10, at: at(10) }
  ];
  const r = w.summarize(rows, { now, days: 7 });

  test('totals', () => {
    expect(r.totals).toMatchObject({ visitors: 2, sessions: 2, views: 3, appStoreVisitors: 1, appStoreClicks: 1, appStoreRate: 0.5, bounceRate: 0.5, pagesPerSession: 1.5 });
  });
  test('sessions keep the outside source, steps and time', () => {
    const s1 = r.recentSessions.find((s) => s.sid === 'S1');
    expect(s1).toMatchObject({ source: 'Instagram', landing: 'favcircles.com/', views: 2, ms: 60000, appStore: true });
    expect(s1.steps.map((x) => x.t)).toEqual(['view', 'view', 'click']);
  });
  test('pages, sources, clicks, per day', () => {
    const home = r.pages.find((p) => p.page === 'favcircles.com/');
    expect(home).toMatchObject({ views: 2, visitors: 2, entries: 2 });
    expect(r.pages.find((p) => p.page === 'favcircles.com/store-owners.html').appStore).toBe(1);
    expect(r.sources.map((s) => s.source).sort()).toEqual(['Direct', 'Instagram']);
    expect(r.clicks[0]).toMatchObject({ kind: 'app_store', clicks: 1, visitors: 1 });
    expect(r.byDay).toHaveLength(7);
    expect(r.byDay[6]).toMatchObject({ visitors: 2, views: 3, appStore: 1 });
    expect(r.places.map((p) => p.place).sort()).toEqual(['America/New York', 'US']);
  });
  test('empty is fine', () => {
    expect(w.summarize([], { now, days: 'all' }).totals.visitors).toBe(0);
  });
});

describe('withTrackerTag', () => {
  test('adds the tag once, before </head>', () => {
    const html = '<!doctype html><html><head><title>x</title></head><body></body></html>';
    const out = withTrackerTag(html);
    expect(out).toContain('<script defer src="/public/t.js"></script></head>');
    expect(withTrackerTag(out)).toBe(out);
  });
  test('falls back to the last </body>; leaves fragments alone', () => {
    expect(withTrackerTag('<p>a</p></body>')).toContain('t.js"></script></body>');
    expect(withTrackerTag('<p>hello</p>')).toBe('<p>hello</p>');
  });
});
