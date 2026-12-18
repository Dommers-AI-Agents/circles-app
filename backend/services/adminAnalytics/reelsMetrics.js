// backend/services/adminAnalytics/reelsMetrics.js
//
// Pure numbers for the admin dashboard's "Reels for You" tab (2026-12-18):
// is the feed's feedback good or poor, and should it stay on? Plain arrays
// in (batches of watch events, profiles, clips), aggregates out. No person's
// id ever leaves this module: everything is counted, nothing is listed.
//
// Units:
// - An EVENT is one reel shown to one person (reelEventFolder's shape).
// - A VIEWER-DAY ("visit") is one person's events on one New York day. A
//   batch is only a flush of ~10 events from the phone, so one sitting is
//   several batches; the person-day is the closest honest "visit" we have.
//   Events carry no time of their own, so an event's day is its batch's
//   createdAt.
const { isFastSkip } = require('../reels/reelEventFolder');
const { localDateKey } = require('../../utils/localClock');
const { toDate, DAY } = require('./metrics');

const TIME_ZONE = 'America/New_York';
const MAX_WATCH_PER_EVENT_MS = 10 * 60 * 1000; // same cap the clip counters use
const LEFT_FAST_MS = 10 * 1000;

/**
 * THE verdict thresholds, in one place. Each check is Healthy at or better
 * than `healthy`, Poor at or worse than `poor`, Watch in between. The verdict
 * is the worst check (any Poor → Poor; else any Watch → Watch; else Healthy).
 * Below `minViewers` different people, `minViewerDays` viewer-days or
 * `minEvents` events in the window (a couple of people's taste isn't a signal), the
 * verdict is "Not enough data yet" (the numbers are still shown).
 *
 * Why these numbers: swiping a short clip away is normal (TikTok-style), so a
 * fast-skip share up to ~45% is fine; past ~65% most of what we show misses.
 * A person who opens the feed and leaves within 10 s found nothing for them.
 * Not for me / Hide / Report are explicit "this is bad"; unplayable is our
 * own breakage.
 */
const VERDICT_RULES = Object.freeze({
  minViewers: 5,
  minViewerDays: 15,
  minEvents: 150,
  checks: Object.freeze([
    { key: 'fastSkipRate', label: 'Swiped away in under 2 s', better: 'lower', healthy: 0.45, poor: 0.65 },
    { key: 'leftWithin10sRate', label: 'Visits that left within 10 s', better: 'lower', healthy: 0.20, poor: 0.40 },
    { key: 'reelsPerViewerDay', label: 'Reels per visit', better: 'higher', healthy: 8, poor: 4 },
    { key: 'negativeRate', label: 'Not for me, hide or report', better: 'lower', healthy: 0.05, poor: 0.12 },
    { key: 'unplayableRate', label: "Reels that wouldn't play", better: 'lower', healthy: 0.03, poor: 0.10 }
  ])
});

const rate = (n, d) => (d > 0 ? n / d : null);
const watchOf = (e) => Math.max(0, Math.min(Number(e.watchedMs) || 0, MAX_WATCH_PER_EVENT_MS));
const dwellOf = (e) => Math.max(0, Number(e.dwellMs) || 0);
const isNegative = (e) => e.notForMe === true || e.hidden === true || e.reported === true;

/** Every New York day key from `days - 1` days before `now` through today. */
function dayKeys(now, days) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const k = localDateKey(TIME_ZONE, new Date(now.getTime() - i * DAY));
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

/**
 * Batches → flat events with their person and New York day, real people only.
 * batches: [{ uid, createdAt, events[] }]
 */
function flatten(batches, { isReal = () => true, dayOk = () => true } = {}) {
  const out = [];
  for (const b of batches || []) {
    if (!b || !b.uid || !isReal(b.uid)) continue;
    const at = toDate(b.createdAt);
    if (!at) continue;
    const day = localDateKey(TIME_ZONE, at);
    if (!dayOk(day)) continue;
    for (const e of b.events || []) if (e && e.key) out.push({ uid: b.uid, day, e });
  }
  return out;
}

/**
 * The headline numbers for a set of flat events. Denominators:
 * - fast skips, feedback and unplayable are shares of ALL events (an
 *   unplayable reel is never a fast skip, see isFastSkip);
 * - completion is a share of PLAYABLE events;
 * - per-visit numbers are per viewer-day.
 */
function summarize(rows) {
  const viewers = new Set();
  const visits = new Map(); // uid|day → { events, dwellMs, watchMs }
  const t = { events: 0, playable: 0, completed: 0, fastSkips: 0, watchMs: 0, liked: 0, notForMe: 0, hidden: 0, hideChannel: 0, reported: 0, unplayable: 0, negative: 0 };
  for (const { uid, day, e } of rows) {
    viewers.add(uid);
    const k = `${uid}|${day}`;
    const v = visits.get(k) || { events: 0, dwellMs: 0, watchMs: 0 };
    v.events++; v.dwellMs += dwellOf(e); v.watchMs += watchOf(e);
    visits.set(k, v);
    t.events++;
    if (!e.unplayable) { t.playable++; if (e.completed) t.completed++; }
    if (isFastSkip(e)) t.fastSkips++;
    t.watchMs += watchOf(e);
    for (const f of ['liked', 'notForMe', 'hidden', 'hideChannel', 'reported', 'unplayable']) if (e[f] === true) t[f]++;
    if (isNegative(e)) t.negative++;
  }
  const viewerDays = visits.size;
  const leftFast = [...visits.values()].filter((v) => v.dwellMs < LEFT_FAST_MS).length;
  return {
    viewers: viewers.size,
    viewerDays,
    events: t.events,
    reelsPerViewerDay: rate(t.events, viewerDays),
    watchMsPerViewerDay: rate(t.watchMs, viewerDays),
    watchMs: t.watchMs,
    completionRate: rate(t.completed, t.playable),
    fastSkips: t.fastSkips,
    fastSkipRate: rate(t.fastSkips, t.events),
    leftWithin10s: leftFast,
    leftWithin10sRate: rate(leftFast, viewerDays),
    feedback: {
      liked: t.liked, notForMe: t.notForMe, hidden: t.hidden, hideChannel: t.hideChannel, reported: t.reported, unplayable: t.unplayable,
      likeRate: rate(t.liked, t.events), notForMeRate: rate(t.notForMe, t.events), hiddenRate: rate(t.hidden, t.events),
      reportedRate: rate(t.reported, t.events)
    },
    negative: t.negative,
    negativeRate: rate(t.negative, t.events),
    unplayableRate: rate(t.unplayable, t.events)
  };
}

/** Per New York day: distinct viewers, reels and watch time. */
function byDay(rows, days) {
  const map = new Map(days.map((d) => [d, { day: d, viewers: new Set(), events: 0, watchMs: 0, fastSkips: 0 }]));
  for (const { uid, day, e } of rows) {
    const r = map.get(day);
    if (!r) continue;
    r.viewers.add(uid); r.events++; r.watchMs += watchOf(e); if (isFastSkip(e)) r.fastSkips++;
  }
  return [...map.values()].map((r) => ({ day: r.day, viewers: r.viewers.size, events: r.events, watchMs: r.watchMs, fastSkipRate: rate(r.fastSkips, r.events) }));
}

/** Moments vs YouTube: share of events and completion rate for each. */
function kindSplit(rows) {
  const total = rows.length;
  return ['youtube', 'moment'].map((kind) => {
    const mine = rows.filter((r) => r.e.kind === kind);
    const playable = mine.filter((r) => !r.e.unplayable);
    return {
      kind,
      events: mine.length,
      share: rate(mine.length, total),
      completionRate: rate(playable.filter((r) => r.e.completed).length, playable.length),
      fastSkipRate: rate(mine.filter((r) => isFastSkip(r.e)).length, mine.length),
      watchMs: mine.reduce((s, r) => s + watchOf(r.e), 0)
    };
  });
}

/**
 * Interests by watched time. An event tagged with several interests credits
 * its whole watch time to each, so the rows overlap (they don't add up to
 * the total). Events with no interest count under "none".
 */
function interestWatch(rows, titles = {}) {
  const map = new Map();
  for (const { e } of rows) {
    const ids = Array.isArray(e.interests) && e.interests.length ? e.interests : ['none'];
    for (const id of ids) {
      const r = map.get(id) || { id, title: titles[id] || (id === 'none' ? 'No interest tag' : id), events: 0, watchMs: 0, completed: 0, playable: 0, fastSkips: 0, liked: 0 };
      r.events++; r.watchMs += watchOf(e);
      if (!e.unplayable) { r.playable++; if (e.completed) r.completed++; }
      if (isFastSkip(e)) r.fastSkips++;
      if (e.liked) r.liked++;
      map.set(id, r);
    }
  }
  return [...map.values()]
    .map((r) => ({ id: r.id, title: r.title, events: r.events, watchMs: r.watchMs, completionRate: rate(r.completed, r.playable), fastSkipRate: rate(r.fastSkips, r.events), likes: r.liked }))
    .sort((a, b) => b.watchMs - a.watchMs);
}

/**
 * Interest picks from reelProfiles: how many people chose each interest.
 * `interests` null/absent = never opened the chooser; [] = chose nothing.
 * profiles: [{ uid, interests }]
 */
function interestPicks(profiles, { isReal = () => true, ids = [], titles = {} } = {}) {
  const real = (profiles || []).filter((p) => p && p.uid && isReal(p.uid));
  const chose = real.filter((p) => Array.isArray(p.interests));
  const counts = new Map(ids.map((id) => [id, 0]));
  for (const p of chose) for (const id of new Set(p.interests)) if (counts.has(id) || !ids.length) counts.set(id, (counts.get(id) || 0) + 1);
  return {
    profiles: real.length,
    chose: chose.filter((p) => p.interests.length > 0).length,
    choseNone: chose.filter((p) => p.interests.length === 0).length,
    neverChose: real.length - chose.length,
    rows: [...counts].map(([id, people]) => ({ id, title: titles[id] || id, people, share: rate(people, chose.length) }))
      .sort((a, b) => b.people - a.people)
  };
}

/**
 * Catalog health from reelClips (+ the catalog meta doc).
 * clips: [{ status, createdAt, location, globalPlaceId, moderationStatus }]
 */
function catalogSummary(clips, meta, now = new Date()) {
  const list = clips || [];
  const active = list.filter((c) => c.status === 'active');
  const byStatus = {};
  for (const c of list) { const s = c.status || 'unknown'; byStatus[s] = (byStatus[s] || 0) + 1; }
  const recent = (c) => { const t = toDate(c.createdAt); return t && now - t <= 7 * DAY; };
  return {
    total: list.length,
    active: active.length,
    hidden: byStatus.hidden || 0,
    byStatus,
    underReview: active.filter((c) => ['under_review', 'removed'].includes(c.moderationStatus)).length,
    addedLast7Days: list.filter(recent).length,
    activeAddedLast7Days: active.filter(recent).length,
    // "Located" = the clip has a map location (reelCatalog's d.location)
    located: active.filter((c) => c.location && c.location.lat != null).length,
    notLocated: active.filter((c) => !(c.location && c.location.lat != null)).length,
    linkedToPlace: active.filter((c) => c.globalPlaceId).length,
    served: meta ? meta.count || 0 : null,
    builtAt: meta ? meta.builtAt || null : null,
    health: meta ? meta.health || null : null
  };
}

/** One check against VERDICT_RULES: 'healthy' | 'watch' | 'poor' | null (no data). */
function grade(check, value) {
  if (value == null) return null;
  if (check.better === 'lower') return value <= check.healthy ? 'healthy' : value >= check.poor ? 'poor' : 'watch';
  return value >= check.healthy ? 'healthy' : value <= check.poor ? 'poor' : 'watch';
}

/** The plain verdict for a summary. */
function verdict(summary, rules = VERDICT_RULES) {
  const checks = rules.checks.map((c) => ({ key: c.key, label: c.label, better: c.better, healthy: c.healthy, poor: c.poor, value: summary[c.key], status: grade(c, summary[c.key]) }));
  if (summary.viewers < rules.minViewers || summary.viewerDays < rules.minViewerDays || summary.events < rules.minEvents) {
    return { status: 'early', label: 'Not enough data yet', reasons: [`${summary.viewers} ${summary.viewers === 1 ? 'person' : 'people'}, ${summary.viewerDays} visits and ${summary.events} reels so far; the verdict starts at ${rules.minViewers} people, ${rules.minViewerDays} visits and ${rules.minEvents} reels.`], checks };
  }
  const poor = checks.filter((c) => c.status === 'poor');
  const watch = checks.filter((c) => c.status === 'watch');
  const status = poor.length ? 'poor' : watch.length ? 'watch' : 'healthy';
  const label = { poor: 'Poor', watch: 'Watch', healthy: 'Healthy' }[status];
  const reasons = (poor.length ? poor : watch).map((c) => c.label);
  return { status, label, reasons, checks };
}

/** Last 7 days vs the 7 before, for the headline numbers (null when a side has no events). */
function trend(rows, days) {
  const last = new Set(days.slice(-7));
  const prev = new Set(days.slice(-14, -7));
  const a = summarize(rows.filter((r) => last.has(r.day)));
  const b = summarize(rows.filter((r) => prev.has(r.day)));
  const pick = (s) => (s.events ? {
    viewers: s.viewers, events: s.events, viewerDays: s.viewerDays, reelsPerViewerDay: s.reelsPerViewerDay, watchMsPerViewerDay: s.watchMsPerViewerDay,
    fastSkipRate: s.fastSkipRate, leftWithin10sRate: s.leftWithin10sRate, completionRate: s.completionRate,
    likeRate: s.feedback.likeRate, negativeRate: s.negativeRate
  } : null);
  return { last7: pick(a), previous7: pick(b) };
}

/**
 * The whole tab. data: { batches, profiles, clips, catalogMeta, capped }.
 */
function reelsReport(data, { now = new Date(), days = 14, isReal = () => true, interestIds = [], titles = {} } = {}) {
  const keys = dayKeys(now, days);
  const inWindow = new Set(keys);
  const rows = flatten(data.batches, { isReal, dayOk: (d) => inWindow.has(d) });
  const summary = summarize(rows);
  return {
    window: { days, from: keys[0], to: keys[keys.length - 1], timeZone: TIME_ZONE },
    verdict: verdict(summary),
    rules: VERDICT_RULES,
    totals: summary,
    byDay: byDay(rows, keys),
    trend: trend(rows, keys),
    kinds: kindSplit(rows),
    interests: interestWatch(rows, titles),
    picks: interestPicks(data.profiles, { isReal, ids: interestIds, titles }),
    catalog: catalogSummary(data.clips, data.catalogMeta, now)
  };
}

module.exports = {
  VERDICT_RULES, TIME_ZONE, LEFT_FAST_MS,
  dayKeys, flatten, summarize, byDay, kindSplit, interestWatch, interestPicks, catalogSummary, grade, verdict, trend, reelsReport
};
