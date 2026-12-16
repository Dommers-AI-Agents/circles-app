// backend/scripts/loadtest/lib/stats.js
//
// Counting what happened, honestly. Pure.
//
// The rule that matters most: a request is throughput only if it SUCCEEDED
// (2xx/3xx). A server that is falling over answers 429 and 503 in a
// millisecond; counted together with successes, the worse it gets the better
// the requests-per-second and latency look. So every outcome has its own
// count, latency percentiles are of successes only, and failures are
// reported beside them, never inside them.
//
// Latencies go in a histogram of fixed, log-spaced buckets, so results from
// several processes or machines can be added together exactly (percentiles
// of percentiles cannot be averaged).

const OUTCOMES = ['ok', 'rateLimited', 'clientError', 'serverError', 'timeout', 'connectionFailed'];

/** Which count a finished request belongs to. `error` is 'timeout' | 'connection' | null. */
function classify(status, error = null) {
  if (error === 'timeout') return 'timeout';
  if (error) return 'connectionFailed';
  if (status >= 200 && status < 400) return 'ok';
  if (status === 429) return 'rateLimited';
  if (status >= 500) return 'serverError';
  return 'clientError';
}

// Buckets: 1 ms to ~5 minutes, 16 per doubling (each about 4.4% wide).
const PER_DOUBLING = 16;
const BUCKETS = 18 * PER_DOUBLING + 1;
const bucketOf = (ms) => (ms <= 1 ? 0 : Math.min(BUCKETS - 1, Math.ceil(Math.log2(ms) * PER_DOUBLING)));
const bucketUpperMs = (index) => Math.pow(2, index / PER_DOUBLING);

class Histogram {
  constructor(counts = null) { this.counts = counts ? counts.slice() : new Array(BUCKETS).fill(0); this.total = this.counts.reduce((n, c) => n + c, 0); }
  record(ms) { this.counts[bucketOf(ms)] += 1; this.total += 1; }
  add(other) { for (let i = 0; i < BUCKETS; i++) this.counts[i] += other.counts[i]; this.total += other.total; return this; }
  /** Since `earlier` (a copy of this one taken before). */
  minus(earlier) { return new Histogram(this.counts.map((c, i) => c - earlier.counts[i])); }
  copy() { return new Histogram(this.counts); }
  /** The latency `p` (0..1) of requests were at or under, in ms; null when empty. */
  percentile(p) {
    if (this.total === 0) return null;
    const rank = Math.max(1, Math.ceil(p * this.total));
    let seen = 0;
    for (let i = 0; i < BUCKETS; i++) { seen += this.counts[i]; if (seen >= rank) return Math.round(bucketUpperMs(i)); }
    return Math.round(bucketUpperMs(BUCKETS - 1));
  }
  toJSON() { return this.counts; }
}

const emptyEndpoint = () => ({ outcomes: Object.fromEntries(OUTCOMES.map((o) => [o, 0])), statuses: {}, latency: new Histogram() });

// Stream events, each its own count: a stream the server refused is a
// different fact from one it ended on schedule or one that just dropped.
const STREAM_EVENTS = ['opened', 'refused', 'refusedAuth', 'endedByServer', 'dropped', 'openFailed', 'closedByUs'];

class Stats {
  constructor() {
    this.endpoints = new Map();
    this.streams = Object.fromEntries(STREAM_EVENTS.map((e) => [e, 0]));
    this.refusedByStatus = {};
    this.late = new Histogram(); // how late each request left, against when it was due
    // Per kind of thing (circles, people, conversations, places): how many
    // launches found some, and how many found none
    this.learned = {};
  }

  learn(kind, found) {
    const entry = this.learned[kind] || (this.learned[kind] = { some: 0, none: 0 });
    entry[found ? 'some' : 'none'] += 1;
  }

  endpoint(name) {
    if (!this.endpoints.has(name)) this.endpoints.set(name, emptyEndpoint());
    return this.endpoints.get(name);
  }

  /** One finished request. `ms` counts toward latency only when it succeeded. */
  record(name, { status = 0, error = null, ms = 0 }) {
    const entry = this.endpoint(name);
    const outcome = classify(status, error);
    entry.outcomes[outcome] += 1;
    const key = error ? error : String(status);
    entry.statuses[key] = (entry.statuses[key] || 0) + 1;
    if (outcome === 'ok') entry.latency.record(ms);
    return outcome;
  }

  stream(event, status = null) {
    this.streams[event] += 1;
    if (status !== null) this.refusedByStatus[status] = (this.refusedByStatus[status] || 0) + 1;
  }

  snapshot() {
    const copy = new Stats();
    this.endpoints.forEach((entry, name) => {
      copy.endpoints.set(name, { outcomes: { ...entry.outcomes }, statuses: { ...entry.statuses }, latency: entry.latency.copy() });
    });
    copy.streams = { ...this.streams };
    copy.refusedByStatus = { ...this.refusedByStatus };
    copy.late = this.late.copy();
    copy.learned = JSON.parse(JSON.stringify(this.learned));
    return copy;
  }

  /** What happened between `earlier` (a snapshot) and now. */
  since(earlier) {
    const delta = new Stats();
    const sub = (now, then = {}) => Object.fromEntries(Object.keys(now).map((k) => [k, now[k] - (then[k] || 0)]).filter(([, v]) => v !== 0));
    this.endpoints.forEach((entry, name) => {
      const before = earlier.endpoints.get(name) || emptyEndpoint();
      delta.endpoints.set(name, {
        outcomes: { ...emptyEndpoint().outcomes, ...sub(entry.outcomes, before.outcomes) },
        statuses: sub(entry.statuses, before.statuses),
        latency: entry.latency.minus(before.latency)
      });
    });
    delta.streams = { ...this.streams }; STREAM_EVENTS.forEach((e) => { delta.streams[e] -= earlier.streams[e]; });
    delta.refusedByStatus = sub(this.refusedByStatus, earlier.refusedByStatus);
    delta.late = this.late.minus(earlier.late);
    return delta;
  }

  /** Adds another process's results into this one. */
  merge(other) {
    other.endpoints.forEach((entry, name) => {
      const mine = this.endpoint(name);
      OUTCOMES.forEach((o) => { mine.outcomes[o] += entry.outcomes[o] || 0; });
      Object.entries(entry.statuses).forEach(([k, v]) => { mine.statuses[k] = (mine.statuses[k] || 0) + v; });
      mine.latency.add(entry.latency);
    });
    STREAM_EVENTS.forEach((e) => { this.streams[e] += other.streams[e] || 0; });
    Object.entries(other.refusedByStatus).forEach(([k, v]) => { this.refusedByStatus[k] = (this.refusedByStatus[k] || 0) + v; });
    this.late.add(other.late);
    Object.entries(other.learned || {}).forEach(([kind, e]) => {
      const mine = this.learned[kind] || (this.learned[kind] = { some: 0, none: 0 });
      mine.some += e.some; mine.none += e.none;
    });
    return this;
  }

  totals() {
    const outcomes = Object.fromEntries(OUTCOMES.map((o) => [o, 0]));
    const latency = new Histogram();
    this.endpoints.forEach((entry) => { OUTCOMES.forEach((o) => { outcomes[o] += entry.outcomes[o]; }); latency.add(entry.latency); });
    const all = OUTCOMES.reduce((n, o) => n + outcomes[o], 0);
    return { outcomes, latency, all, failed: all - outcomes.ok };
  }

  toJSON() {
    return {
      endpoints: Object.fromEntries([...this.endpoints].map(([name, e]) => [name, { outcomes: e.outcomes, statuses: e.statuses, latency: e.latency.toJSON() }])),
      streams: this.streams, refusedByStatus: this.refusedByStatus, late: this.late.toJSON(), learned: this.learned
    };
  }

  static fromJSON(json) {
    const stats = new Stats();
    Object.entries(json.endpoints || {}).forEach(([name, e]) => {
      stats.endpoints.set(name, { outcomes: { ...emptyEndpoint().outcomes, ...e.outcomes }, statuses: { ...e.statuses }, latency: new Histogram(e.latency) });
    });
    stats.streams = { ...stats.streams, ...(json.streams || {}) };
    stats.refusedByStatus = { ...(json.refusedByStatus || {}) };
    if (json.late) stats.late = new Histogram(json.late);
    stats.learned = JSON.parse(JSON.stringify(json.learned || {}));
    return stats;
  }
}

const ms = (value) => (value === null ? '-' : value >= 10000 ? `${(value / 1000).toFixed(0)}s` : value >= 1000 ? `${(value / 1000).toFixed(1)}s` : `${value}ms`);

/** One line for the interval just ended. */
function intervalLine({ elapsedS, wantOpen, phonesOpen, streamsOpen, delta, seconds, loopLagMs }) {
  const t = delta.totals();
  const o = t.outcomes;
  const clock = `${String(Math.floor(elapsedS / 60)).padStart(2, '0')}:${String(Math.floor(elapsedS % 60)).padStart(2, '0')}`;
  return `${clock} phones ${phonesOpen}/${wantOpen} streams ${streamsOpen} (+${delta.streams.opened} refused ${delta.streams.refused + delta.streams.refusedAuth} dropped ${delta.streams.dropped + delta.streams.openFailed})`
    + ` | ok ${(o.ok / seconds).toFixed(1)}/s p50 ${ms(t.latency.percentile(0.5))} p95 ${ms(t.latency.percentile(0.95))} p99 ${ms(t.latency.percentile(0.99))}`
    + ` | 429 ${o.rateLimited} 5xx ${o.serverError} timeout ${o.timeout} conn ${o.connectionFailed} 4xx ${o.clientError}`
    + ` | lag ${Math.round(loopLagMs)}ms`;
}

/** The end-of-run table, one row per endpoint. Successes and failures in separate columns. */
function summaryTable(stats, seconds) {
  const rows = [...stats.endpoints].sort((a, b) => b[1].outcomes.ok - a[1].outcomes.ok);
  const lines = [];
  const pad = (text, width) => String(text).padStart(width);
  lines.push(`${'endpoint'.padEnd(46)}${pad('ok', 9)}${pad('ok/s', 8)}${pad('p50', 7)}${pad('p95', 7)}${pad('p99', 7)}${pad('429', 8)}${pad('5xx', 8)}${pad('timeout', 8)}${pad('conn', 7)}${pad('4xx', 7)}`);
  const row = (name, outcomes, latency) => `${name.slice(0, 45).padEnd(46)}${pad(outcomes.ok, 9)}${pad((outcomes.ok / seconds).toFixed(1), 8)}${pad(ms(latency.percentile(0.5)), 7)}${pad(ms(latency.percentile(0.95)), 7)}${pad(ms(latency.percentile(0.99)), 7)}${pad(outcomes.rateLimited, 8)}${pad(outcomes.serverError, 8)}${pad(outcomes.timeout, 8)}${pad(outcomes.connectionFailed, 7)}${pad(outcomes.clientError, 7)}`;
  rows.forEach(([name, e]) => lines.push(row(name, e.outcomes, e.latency)));
  const t = stats.totals();
  lines.push(row('ALL', t.outcomes, t.latency));
  const s = stats.streams;
  lines.push('');
  lines.push(`streams: opened ${s.opened}, refused ${s.refused} ${JSON.stringify(stats.refusedByStatus)}, refused sign-in ${s.refusedAuth}, ended by server on schedule ${s.endedByServer}, dropped ${s.dropped}, never connected ${s.openFailed}`);
  lines.push(`requests: ${t.all} sent, ${t.outcomes.ok} succeeded, ${t.failed} failed (${t.all ? ((t.failed / t.all) * 100).toFixed(2) : '0.00'}%). Latency and ok/s count successes only.`);
  const kinds = Object.entries(stats.learned);
  if (kinds.length > 0) {
    const share = (e) => `${Math.round((e.some / Math.max(1, e.some + e.none)) * 100)}%`;
    lines.push(`launches that found something to open: ${kinds.map(([kind, e]) => `${kind} ${share(e)}`).join(', ')} (low = thin seed data or a changed answer shape: screens and writes were skipped)`);
  }
  lines.push(`generator: requests left p50 ${ms(stats.late.percentile(0.5))} / p99 ${ms(stats.late.percentile(0.99))} after they were due (large = this machine is the bottleneck, not the server)`);
  return lines.join('\n');
}

module.exports = { OUTCOMES, STREAM_EVENTS, classify, Histogram, Stats, intervalLine, summaryTable, bucketOf, bucketUpperMs };
