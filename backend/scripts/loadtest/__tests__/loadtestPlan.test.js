// The pure parts of the load generator: the run's shape, the app's timing
// rules, the population, and the counting.
const stages = require('../lib/stages');
const cadence = require('../lib/cadence');
const { Stats, Histogram, classify, summaryTable, intervalLine } = require('../lib/stats');
const { createPopulation, stableId, longTail, rng } = require('../lib/population');
const { Phone } = require('../lib/phone');

describe('stages', () => {
  test('durations', () => {
    expect(stages.parseDuration('90s')).toBe(90000);
    expect(stages.parseDuration('5m')).toBe(300000);
    expect(stages.parseDuration('1h')).toBe(3600000);
    expect(stages.parseDuration('30')).toBe(30000);
    expect(() => stages.parseDuration('soon')).toThrow(/not a duration/);
  });

  test('each stage climbs in a straight line, then holds', () => {
    const plan = stages.parseStages('5000:5m,20000:10m,50000:10m', '2m');
    expect(plan.map((s) => [s.from, s.target, s.rampMs, s.holdMs])).toEqual([[0, 5000, 120000, 300000], [5000, 20000, 120000, 600000], [20000, 50000, 120000, 600000]]);
    expect(stages.totalMs(plan)).toBe(31 * 60000);
    expect(stages.peakUsers(plan)).toBe(50000);
    expect(stages.targetAt(plan, 0)).toBe(0);
    expect(stages.targetAt(plan, 60000)).toBe(2500);       // halfway up the first climb
    expect(stages.targetAt(plan, 120000)).toBe(5000);
    expect(stages.targetAt(plan, 400000)).toBe(5000);      // holding
    expect(stages.targetAt(plan, 420000 + 60000)).toBe(12500);
    expect(stages.targetAt(plan, 30 * 60000)).toBe(50000);
    expect(stages.targetAt(plan, 31 * 60000)).toBe(0);     // over
    expect(stages.stageIndexAt(plan, 500000)).toBe(1);
  });

  test('a stage can set its own climb, and can wind down', () => {
    const plan = stages.parseStages('100:1m:30s,0:10s:20s');
    expect(stages.targetAt(plan, 15000)).toBe(50);
    expect(stages.targetAt(plan, 100000)).toBe(50); // halfway down
    expect(() => stages.parseStages('')).toThrow(/empty/);
    expect(() => stages.parseStages('abc:5m')).toThrow(/whole number/);
    expect(() => stages.parseStages('5000')).toThrow(/users:hold/);
  });

  test('shards split the phones with none shared and none missing', () => {
    expect(stages.parseShard(undefined)).toEqual({ index: 0, of: 1 });
    expect(stages.parseShard('2/4')).toEqual({ index: 1, of: 4 });
    expect(() => stages.parseShard('5/4')).toThrow(/i\/n/);
    expect(() => stages.parseShard('0/4')).toThrow(/i\/n/);
    [0, 1, 3, 4, 5, 101, 50000].forEach((target) => {
      const shards = [0, 1, 2, 3].map((index) => ({ index, of: 4 }));
      expect(shards.reduce((n, s) => n + stages.shardShare(target, s), 0)).toBe(target);
      const members = shards.flatMap((s) => Array.from({ length: stages.shardShare(target, s) }, (_, j) => stages.shardMember(j, s)));
      expect(new Set(members).size).toBe(target);
      expect(Math.max(-1, ...members)).toBe(target - 1);
    });
  });
});

describe('cadence: the app\'s own rules (RealtimePolicy.swift)', () => {
  test('stream reconnects back off 10 s doubling to 200 s, spread from half to one and a half', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 99].map((a) => cadence.reconnectDelay(a, 0.5))).toEqual([10, 20, 40, 80, 160, 200, 200, 200]);
    expect(cadence.reconnectDelay(1, 0)).toBe(5);
    expect(cadence.reconnectDelay(1, 1)).toBe(15);
    expect(cadence.reconnectDelay(6, 1)).toBe(300); // never past 5 minutes
  });

  test('a refused sign-in is not retried; Retry-After is never undercut', () => {
    expect(cadence.streamRetry({ status: 401, attempt: 1, random: 0.5 })).toEqual({ waitForNewToken: true });
    expect(cadence.streamRetry({ status: 403, attempt: 1, random: 0.5 })).toEqual({ waitForNewToken: true });
    expect(cadence.streamRetry({ status: 429, retryAfter: 60, attempt: 1, random: 0 })).toEqual({ wait: 60 });
    expect(cadence.streamRetry({ status: 503, retryAfter: 60, attempt: 1, random: 1 })).toEqual({ wait: 90 });
    expect(cadence.streamRetry({ status: 429, retryAfter: 5000, attempt: 1, random: 0 })).toEqual({ wait: 900 });
    expect(cadence.streamRetry({ status: 429, retryAfter: 2, attempt: 3, random: 0.5 })).toEqual({ wait: 40 });
    expect(cadence.streamRetry({ status: null, attempt: 2, random: 0.5 })).toEqual({ wait: 20 });
    expect(cadence.streamRetry({ status: 500, retryAfter: 60, attempt: 1, random: 0.5 })).toEqual({ wait: 10 });
  });

  test('a stream must stay healthy a minute before a drop counts as the first again', () => {
    expect(cadence.nextReconnectAttempt(4, 61)).toBe(1);
    expect(cadence.nextReconnectAttempt(4, 30)).toBe(5);
    expect(cadence.nextReconnectAttempt(0, null)).toBe(1);
  });

  test('after the server ends a stream on schedule: 0.5 to 3 s, no backoff', () => {
    expect(cadence.resumeDelay(0)).toBe(0.5);
    expect(cadence.resumeDelay(1)).toBe(3);
  });

  test('polls: 60 s and 5 min with a stream; the server\'s 20 s and 30 s without', () => {
    const config = { stream: true, messagePollSeconds: 60, messagePollSecondsNoStream: 20 };
    expect(cadence.messagePollInterval({ streamHealthy: true, config })).toBe(60);
    expect(cadence.messagePollInterval({ streamHealthy: false, config })).toBe(20);
    expect(cadence.messagePollInterval({ streamHealthy: true, messagesTabActive: true, config })).toBe(20);
    expect(cadence.messagePollInterval({ streamHealthy: false, messagesTabActive: true, config })).toBe(5);
    // no settings from the server: the app's built-in 60 and 10
    expect(cadence.messagePollInterval({ streamHealthy: true })).toBe(60);
    expect(cadence.messagePollInterval({ streamHealthy: false })).toBe(10);
    expect(cadence.messagePollInterval({ streamHealthy: true, config: { messagePollSeconds: 3 } })).toBe(15);
    expect(cadence.bellPollInterval(true)).toBe(300);
    expect(cadence.bellPollInterval(false)).toBe(30);
    expect(cadence.streamEnabled(null)).toBe(true);
    expect(cadence.streamEnabled({ stream: false })).toBe(false);
  });

  test('the launch burst: median about 17 requests in 10 s, p90 about 43, never under the core', () => {
    const random = rng('burst');
    const sizes = Array.from({ length: 20000 }, () => cadence.launchSize(random(), random())).sort((a, b) => a - b);
    expect(Math.min(...sizes)).toBe(cadence.LAUNCH_CORE.length);
    expect(sizes[10000]).toBeGreaterThanOrEqual(16);
    expect(sizes[10000]).toBeLessThanOrEqual(18);
    expect(sizes[18000]).toBeGreaterThanOrEqual(39);
    expect(sizes[18000]).toBeLessThanOrEqual(47);
    expect(cadence.LAUNCH_CORE.every((step) => step.at <= 10)).toBe(true);
    const names = cadence.LAUNCH_CORE.map((s) => s.name);
    ['GET /api/config/client', 'GET /api/users/me', 'GET /api/connections', 'GET /api/circles', 'GET /api/network/activities',
      'GET /api/messages/conversations', 'GET /api/messages/unread-count', 'GET /api/notifications/unread-count',
      'POST /api/places/batch', 'GET /api/network/places/viewport'].forEach((name) => expect(names).toContain(name));
  });

  test('a screen is only opened by someone who has what it shows', () => {
    const nobody = { circles: [], people: [], conversations: [], places: [] };
    for (let r = 0; r < 1; r += 0.05) expect(cadence.pickAction(cadence.SCREENS, nobody, r).needs).toBeNull();
    expect(cadence.pickAction(cadence.WRITES, nobody, 0.5)).toBeNull();
    const someone = { circles: ['c1'], people: [], conversations: ['v1'], places: [] };
    expect(cadence.pickAction(cadence.SCREENS, someone, 0).name).toBe('GET /api/circles/:id/places');
    expect(cadence.pickAction(cadence.WRITES, someone, 0.99).name).toBe('POST /api/messages/conversations/:id/messages');
  });

  test('ids for later screens come out of the launch answers', () => {
    expect(cadence.learnIds('circles', { circles: [{ id: 'a' }, { id: 'b' }] })).toEqual({ circles: ['a', 'b'] });
    expect(cadence.learnIds('connections', { connections: [{ status: 'accepted', connectedUser: { id: 'u1' } }, { status: 'pending', connectedUser: { id: 'u2' } }] })).toEqual({ people: ['u1'] });
    expect(cadence.learnIds('conversations', { conversations: [{ id: 'v' }] })).toEqual({ conversations: ['v'] });
    expect(cadence.learnIds('places', { places: [{ id: 'p' }] })).toEqual({ places: ['p'] });
    expect(cadence.learnIds('circles', null)).toEqual({ circles: [] });
  });

  test('the map request and the wait between rare events', () => {
    expect(cadence.viewportPath({ lat: 35.2, lng: -80.8 }, 0)).toBe('/api/network/places/viewport?centerLat=35.2&centerLng=-80.8&radiusM=1500&limit=200&lean=1');
    expect(cadence.nextEventIn(0, 0.5)).toBe(Infinity);
    expect(cadence.nextEventIn(60, 1 - Math.exp(-1))).toBeCloseTo(60, 5); // once a minute on average
  });
});

describe('stats: failures are never throughput', () => {
  test('every outcome has its own count', () => {
    expect(classify(200)).toBe('ok');
    expect(classify(304)).toBe('ok');
    expect(classify(429)).toBe('rateLimited');
    expect(classify(500)).toBe('serverError');
    expect(classify(503)).toBe('serverError');
    expect(classify(404)).toBe('clientError');
    expect(classify(0, 'timeout')).toBe('timeout');
    expect(classify(0, 'connection')).toBe('connectionFailed');
  });

  test('a flood of instant 429s and 503s does not improve the latency or the rate', () => {
    const stats = new Stats();
    for (let i = 0; i < 100; i++) stats.record('GET /x', { status: 200, ms: 800 });
    for (let i = 0; i < 5000; i++) stats.record('GET /x', { status: i % 2 ? 429 : 503, ms: 1 });
    for (let i = 0; i < 10; i++) stats.record('GET /x', { error: 'timeout', ms: 30000 });
    stats.record('GET /x', { error: 'connection', ms: 2 });
    const t = stats.totals();
    expect(t.outcomes).toEqual({ ok: 100, rateLimited: 2500, clientError: 0, serverError: 2500, timeout: 10, connectionFailed: 1 });
    expect(t.latency.total).toBe(100);
    expect(t.latency.percentile(0.5)).toBeGreaterThanOrEqual(780);
    expect(t.failed).toBe(5011);
    const table = summaryTable(stats, 10);
    expect(table).toMatch(/GET \/x\s+100\s+10\.0/); // 100 successes in 10 s = 10/s, not 511/s
    expect(table).toMatch(/5111 sent, 100 succeeded, 5011 failed/);
  });

  test('percentiles are within a bucket (about 4%) of the truth', () => {
    const h = new Histogram();
    for (let ms = 1; ms <= 1000; ms++) h.record(ms);
    [[0.5, 500], [0.95, 950], [0.99, 990]].forEach(([p, truth]) => {
      expect(h.percentile(p)).toBeGreaterThanOrEqual(truth);
      expect(h.percentile(p)).toBeLessThanOrEqual(truth * 1.05);
    });
    expect(new Histogram().percentile(0.5)).toBeNull();
  });

  test('intervals are differences, and shards add up exactly through JSON', () => {
    const a = new Stats();
    a.record('GET /a', { status: 200, ms: 100 });
    const before = a.snapshot();
    a.record('GET /a', { status: 200, ms: 400 });
    a.record('GET /a', { status: 503, ms: 1 });
    a.record('GET /b', { status: 200, ms: 50 });
    a.stream('opened'); a.stream('refused', 429);
    const delta = a.since(before);
    expect(delta.totals().outcomes).toMatchObject({ ok: 2, serverError: 1 });
    expect(delta.endpoints.get('GET /a').latency.total).toBe(1);
    expect(delta.streams).toMatchObject({ opened: 1, refused: 1 });

    const b = new Stats();
    for (let i = 0; i < 98; i++) b.record('GET /a', { status: 200, ms: 20 });
    b.stream('refused', 429); b.stream('endedByServer');
    const merged = new Stats().merge(Stats.fromJSON(JSON.parse(JSON.stringify(a)))).merge(Stats.fromJSON(JSON.parse(JSON.stringify(b))));
    expect(merged.endpoints.get('GET /a').outcomes).toMatchObject({ ok: 100, serverError: 1 });
    expect(merged.endpoints.get('GET /a').latency.percentile(0.5)).toBeLessThanOrEqual(21);
    expect(merged.endpoints.get('GET /a').latency.percentile(0.995)).toBeGreaterThanOrEqual(400);
    expect(merged.streams).toMatchObject({ opened: 1, refused: 2, endedByServer: 1 });
    expect(merged.refusedByStatus).toEqual({ 429: 2 });
    expect(intervalLine({ elapsedS: 75, wantOpen: 10, phonesOpen: 9, streamsOpen: 8, delta, seconds: 10, loopLagMs: 3 }))
      .toMatch(/^01:15 phones 9\/10 streams 8 .*ok 0\.2\/s .*5xx 1 /);
  });
});

describe('population', () => {
  test('the same seed gives the same people; ids are not sequential and addresses cannot be delivered to', () => {
    const a = createPopulation({ users: 1000 });
    const b = createPopulation({ users: 1000 });
    expect(a.user(7)).toEqual(b.user(7));
    expect(a.user(7).uid).toMatch(/^lt[0-9a-f]{16}$/); // letters and digits only: no `_`, no `.`
    expect(a.user(7).uid).not.toContain('.'); // the server rewrites dotted ids
    expect(createPopulation({ users: 1000, seed: 'other' }).user(7).uid).not.toBe(a.user(7).uid);
    const { isTestEmail, isHiddenAccount } = require('../../../services/hiddenAccounts');
    for (let i = 0; i < 200; i++) {
      const person = a.user(i);
      expect(person.email).toMatch(/@loadtest\.invalid$/);
      // not a test account: the server does less work for those
      expect(isTestEmail(person.email)).toBe(false);
      expect(isHiddenAccount({ email: person.email })).toBe(false);
    }
    expect(stableId('x', 1)).toBe(stableId('x', 1));
  });

  test('sizes are long-tailed, not flat', () => {
    const random = rng('tail');
    const draws = Array.from({ length: 20000 }, () => longTail(random, 6, 400)).sort((x, y) => x - y);
    expect(draws[10000]).toBeGreaterThanOrEqual(5);
    expect(draws[10000]).toBeLessThanOrEqual(7);
    expect(draws[18000]).toBeGreaterThan(15);  // p90 well above the median
    expect(draws[19999]).toBeLessThanOrEqual(400);
  });

  test('a pair is connected once, both people list each other, nobody themselves', () => {
    const population = createPopulation({ users: 400 });
    const { pairs, neighbours } = population.buildGraph(3);
    const keys = pairs.map(([low, high]) => `${low}-${high}`);
    expect(new Set(keys).size).toBe(pairs.length);
    pairs.forEach(([low, high, requester]) => {
      expect(low).toBeLessThan(high);
      expect([low, high]).toContain(requester);
      expect(neighbours[low]).toContain(high);
      expect(neighbours[high]).toContain(low);
    });
    expect(neighbours.reduce((n, list) => n + list.length, 0)).toBe(pairs.length * 2);
  });

  test('saves point at shared venues near the person\'s city, and popular venues repeat', () => {
    const population = createPopulation({ users: 300, venuesPerCity: 500 });
    const saved = new Map();
    for (let i = 0; i < 300; i++) {
      population.circlesOf(i, { circlesMedian: 2, placesMedian: 6 }).forEach((circle) => {
        expect(['public', 'myNetwork', 'private']).toContain(circle.privacy);
        expect(new Set(circle.places.map((p) => p.id)).size).toBe(circle.places.length);
        circle.places.forEach((place) => {
          expect(Math.abs(place.venue.lat - place.venue.city.lat)).toBeLessThan(0.13);
          saved.set(place.venue.id, (saved.get(place.venue.id) || 0) + 1);
        });
      });
    }
    expect(Math.max(...saved.values())).toBeGreaterThan(5); // some places are on many lists
    expect(population.venue(0, 3)).toEqual(population.venue(0, 3));
  });
});

describe('a simulated phone', () => {
  // A hand-cranked clock and a transport that answers at once
  const world = ({ streamStatus = 200 } = {}) => {
    let now = 0; let seq = 0;
    const timers = new Map();
    const sent = []; const streams = [];
    const stats = new Stats();
    const transport = {
      request: async (id, request) => {
        sent.push({ at: now, ...request });
        const bodies = {
          '/api/config/client': { success: true, data: { realtime: { stream: true, messagePollSeconds: 60, messagePollSecondsNoStream: 20 } } },
          '/api/circles': { circles: [{ id: 'c1' }] }
        };
        return { status: 200, error: null, body: request.wantBody ? (bodies[request.path] || {}) : undefined };
      },
      openStream: (id, token, handlers) => {
        const stream = { handlers, at: now, closed: false, close: () => { stream.closed = true; } };
        streams.push(stream);
        if (streamStatus === 200) handlers.onOpen(); else handlers.onRefused({ status: streamStatus, retryAfter: null });
        return stream;
      }
    };
    const phone = new Phone({
      id: 0, token: 't', lat: 35.2, lng: -80.8, transport, stats, options: { screensPerHour: 0, writesPerHour: 0 },
      random: () => 0.5, now: () => now,
      setTimer: (fn, ms) => { const id = ++seq; timers.set(id, { at: now + ms, fn }); return id; },
      clearTimer: (id) => timers.delete(id)
    });
    const advance = async (seconds) => {
      const until = now + seconds * 1000;
      for (;;) {
        const next = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
        for (let i = 0; i < 10; i++) await Promise.resolve();
      }
      now = until;
    };
    const count = (path, from = 0) => sent.filter((r) => r.path === path && r.at >= from * 1000).length;
    return { phone, advance, sent, streams, stats, count, timers };
  };

  test('launch: the burst within 10 s, signed in, one stream', async () => {
    const w = world();
    w.phone.launch();
    await w.advance(10);
    const paths = w.sent.map((r) => r.path.split('?')[0]);
    ['/api/config/client', '/api/users/me', '/api/circles', '/api/connections', '/api/network/activities', '/api/messages/conversations',
      '/api/messages/unread-count', '/api/notifications/unread-count', '/api/places/batch', '/api/network/places/viewport'].forEach((p) => expect(paths).toContain(p));
    expect(w.sent.length).toBeGreaterThanOrEqual(cadence.LAUNCH_CORE.length); // a quiet launch; the sizes test covers the spread
    expect(w.sent.filter((r) => r.path !== '/api/config/client').every((r) => r.token === 't')).toBe(true);
    expect(w.sent.find((r) => r.path.startsWith('/api/places/batch')).body).toEqual({ circleIds: ['c1'], lean: true });
    expect(w.streams).toHaveLength(1);
    expect(w.stats.streams.opened).toBe(1);
  });

  test('with a healthy stream: unread messages every 60 s, the bell every 5 min', async () => {
    const w = world();
    w.phone.launch();
    await w.advance(10);
    await w.advance(600);
    expect(w.count('/api/messages/unread-count', 10)).toBe(10);
    expect(w.count('/api/notifications/unread-count', 10)).toBe(2);
    expect(w.streams).toHaveLength(1);
  });

  test('a refused stream: faster polling, and retries that back off', async () => {
    const w = world({ streamStatus: 429 });
    w.phone.launch();
    await w.advance(10);
    await w.advance(600);
    expect(w.count('/api/messages/unread-count', 10)).toBe(30);   // every 20 s
    expect(w.count('/api/notifications/unread-count', 10)).toBe(20); // every 30 s
    // tries at about 1, +10, +20, +40, +80, +160, +200 s: not one a second
    expect(w.streams.length).toBeGreaterThanOrEqual(6);
    expect(w.streams.length).toBeLessThanOrEqual(8);
    expect(w.stats.streams).toMatchObject({ opened: 0, refused: w.streams.length });
    expect(w.stats.refusedByStatus).toEqual({ 429: w.streams.length });
  });

  test('a refused sign-in is not asked again', async () => {
    const w = world({ streamStatus: 401 });
    w.phone.launch();
    await w.advance(900);
    expect(w.streams).toHaveLength(1);
    expect(w.stats.streams.refusedAuth).toBe(1);
  });

  test('when the server ends the stream on schedule the phone comes straight back; a drop backs off', async () => {
    const w = world();
    w.phone.launch();
    await w.advance(120);
    w.streams[0].handlers.onEnd({ opened: true, byServer: true });
    await w.advance(3);
    expect(w.streams).toHaveLength(2);
    expect(w.stats.streams).toMatchObject({ opened: 2, endedByServer: 1, dropped: 0 });
    w.streams[1].handlers.onEnd({ opened: true, byServer: false }); // died 3 s after opening: not healthy yet
    await w.advance(9);
    expect(w.streams).toHaveLength(2);
    await w.advance(2);
    expect(w.streams).toHaveLength(3);
    expect(w.stats.streams.dropped).toBe(1);
  });

  test('closing the app closes the stream and stops everything', async () => {
    const w = world();
    w.phone.launch();
    await w.advance(30);
    const before = w.sent.length;
    w.phone.close();
    await w.advance(900);
    expect(w.sent.length).toBe(before);
    expect(w.streams[0].closed).toBe(true);
    expect(w.timers.size).toBe(0);
  });
});
