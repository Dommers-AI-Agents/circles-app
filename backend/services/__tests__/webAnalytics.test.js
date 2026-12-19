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
    // Its new address too (config/webAppHost)
    const moved = w.normalizeHit({ ...base, t: 'view', url: 'https://my.favcircles.com/messages/abc', title: 'Chat with Jane' }, ctx);
    expect(moved.title).toBe('');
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
    expect(w.classifyClick('https://my.favcircles.com/login', { host: 'favcircles.com' })).toBe('web_app');
    expect(w.classifyClick('https://my.favcircles.com/map', { host: 'my.favcircles.com' })).toBe('internal');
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

// Security review 2026-12-18: anyone can post beacons, rows were kept for
// ever and the report loaded every one of them
describe('a flood costs little', () => {
  const hit = { t: 'view', vid: 'abcdefgh1234', sid: 'abcdefgh5678', url: 'https://favcircles.com/', title: 'Home' };
  const ctx = { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1', production: true, now: new Date('2026-12-18T12:00:00.000Z') };

  test('each row says when it may be deleted: a real date, past the longest report', async () => {
    const added = [];
    const db = { collection: () => ({ add: async (row) => { added.push(row); } }) };
    expect(await w.record(hit, ctx, { db })).toBe(true);
    expect(added[0].at).toBe('2026-12-18T12:00:00.000Z');
    expect(added[0].expiresAt).toBeInstanceOf(Date);
    expect(w.RETENTION_DAYS).toBeGreaterThan(365);
    expect(added[0].expiresAt.getTime()).toBe(Date.parse(added[0].at) + w.RETENTION_DAYS * 86400000);
    expect(await w.record({ ...hit, vid: 'x' }, ctx, { db })).toBe(false);
    expect(added).toHaveLength(1);
  });

  const fakeDb = (rows, seen) => {
    const make = (state) => ({
      where: (field, op, value) => make({ ...state, where: [field, op, value] }),
      orderBy: (field, dir) => make({ ...state, orderBy: [field, dir] }),
      limit: (n) => make({ ...state, limit: n }),
      select: (...fields) => make({ ...state, fields }),
      get: async () => {
        seen.push(state);
        let out = rows.filter((r) => !state.where || r.at >= state.where[2]);
        if (state.orderBy) out = [...out].sort((a, b) => (a.at < b.at ? 1 : -1));
        if (state.limit) out = out.slice(0, state.limit);
        return { docs: out.map((r) => ({ data: () => r })) };
      }
    });
    return { collection: () => make({}) };
  };
  const rowsOf = (n) => Array.from({ length: n }, (_, i) => ({ t: 'view', vid: `visitor${String(i).padStart(5, '0')}`, sid: `session${String(i).padStart(5, '0')}`, host: 'favcircles.com', path: '/', source: 'Direct', at: new Date(Date.parse('2026-12-18T00:00:00.000Z') + i * 1000).toISOString() }));

  test('the report reads the newest rows up to a cap, and says when there were more', async () => {
    const old = process.env.WEB_REPORT_MAX_ROWS;
    process.env.WEB_REPORT_MAX_ROWS = '100';
    const seen = [];
    const big = await w.report({ days: 7 }, { db: fakeDb(rowsOf(250), seen), now: () => new Date('2026-12-18T12:00:00.000Z') });
    expect(seen[0]).toMatchObject({ orderBy: ['at', 'desc'], limit: 100 });
    expect(seen[0].where[0]).toBe('at');
    expect(big).toMatchObject({ truncated: true, rowsRead: 100, maxRows: 100 });
    expect(big.note).toMatch(/newest 100 events/);
    expect(big.totals.visitors).toBe(100);

    const small = await w.report({ days: 7 }, { db: fakeDb(rowsOf(30), seen), now: () => new Date('2026-12-18T12:00:00.000Z') });
    expect(small).toMatchObject({ truncated: false, rowsRead: 30, note: null });
    expect(small.totals.visitors).toBe(30);
    if (old === undefined) delete process.env.WEB_REPORT_MAX_ROWS; else process.env.WEB_REPORT_MAX_ROWS = old;
    expect(w.REPORT_MAX_ROWS).toBe(50000);
  });

  test('an address has a daily allowance shared by every server copy, spent in chunks', async () => {
    const calls = [];
    let used = 0;
    const limit = w.CHUNK * 2;
    const dailyBudget = { consume: async (bucket, key, amount) => {
      calls.push({ bucket, key, amount });
      if (used + amount > limit) return { allowed: false, used, limit };
      used += amount;
      return { allowed: true, used, limit };
    } };
    const deps = { dailyBudget, now: () => new Date('2026-12-18T12:00:00.000Z') };
    const results = [];
    for (let i = 0; i < limit + 10; i += 1) results.push(await w.allowedToday('203.0.113.9', deps));
    expect(results.filter(Boolean)).toHaveLength(limit);
    expect(results.slice(limit)).toEqual(Array(10).fill(false));
    // Two chunks granted, one refused; after that the address costs no more reads
    expect(calls).toHaveLength(3);
    expect(calls[0]).toMatchObject({ bucket: 'webTrack', amount: w.CHUNK });
    expect(calls[0].key).toMatch(/^ip_[0-9a-f]{24}$/);
    expect(calls[0].key).not.toContain('203');
    // Another address is its own count; the next day starts again
    expect(await w.allowedToday('198.51.100.7', deps)).toBe(false); // the fake's one counter is spent
    expect(calls[3].key).not.toBe(calls[0].key);
    used = 0;
    expect(await w.allowedToday('203.0.113.9', { dailyBudget, now: () => new Date('2026-12-19T00:00:01.000Z') })).toBe(true);
  });

  test('the allowance exists and lets beacons through when Firestore fails', () => {
    const { BUCKETS, limitFor } = require('../dailyBudget');
    expect(BUCKETS.webTrack.failOpen).toBe(true);
    expect(limitFor('webTrack')).toBeGreaterThanOrEqual(1000);
  });
});
