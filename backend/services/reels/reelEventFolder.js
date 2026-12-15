// backend/services/reels/reelEventFolder.js — what watching teaches the
// ranker (Reels for You, 2026-12-15). Pure: a profile and a batch of watch
// events in, the updated learned scores out, plus per-clip counters.
//
// Mostly what people watch, not what they tap (like TikTok): finishing,
// rewatching and how much was watched count up; swiping away in under two
// seconds counts down; Like, Not for me and Hide are the strong signals.
// Old learning fades with a 14-day half-life so tastes can change.

const HALF_LIFE_DAYS = 14;
const CLAMP = 10;
const FAST_SKIP_MS = 2000;
const MAX_SEEN = 2000;

const clamp = (x) => Math.max(-CLAMP, Math.min(CLAMP, x));

/** One event's weight. Pure. */
function signalFor(e) {
  if (e.unplayable) return 0;
  const duration = Math.max(1, e.durationMs || 0);
  const watched = Math.min(1, (e.watchedMs || 0) / duration);
  const fast = isFastSkip(e);
  return (e.liked ? 1 : 0)
    + (e.notForMe ? -1.5 : 0)
    + (e.hidden ? -1.5 : 0)
    + (e.reported ? -2 : 0)
    + (e.completed ? 0.6 : 0)
    + 0.4 * watched
    + 0.15 * Math.min(3, e.replays || 0)
    + (fast ? -0.5 : 0);
}

const isFastSkip = (e) => !e.completed && (e.dwellMs || 0) < FAST_SKIP_MS && !e.unplayable;

function decayed(map, days) {
  const factor = Math.pow(2, -Math.max(0, days) / HALF_LIFE_DAYS);
  const out = {};
  for (const [k, v] of Object.entries(map || {})) {
    const next = v * factor;
    if (Math.abs(next) >= 0.01) out[k] = next;
  }
  return out;
}

/**
 * profile: { scores, channelScores, seen, hidden, hiddenChannels, eventCount, scoresAt }
 * events: [{ key, kind, interests[], channel, dwellMs, watchedMs, durationMs, completed,
 *   replays, liked, notForMe, hidden, hideChannel, reported, unplayable }]
 * Returns { profile, clipDeltas: Map(videoId → counters), momentViews: [momentId] }.
 */
function foldEvents(profile = {}, events = [], now = new Date()) {
  const nowIso = now.toISOString();
  const days = profile.scoresAt ? (now - new Date(profile.scoresAt)) / 86400000 : 0;
  const scores = decayed(profile.scores, days);
  const channelScores = decayed(profile.channelScores, days);
  const seen = { ...(profile.seen || {}) };
  const hidden = { ...(profile.hidden || {}) };
  const hiddenChannels = new Set(profile.hiddenChannels || []);
  const clipDeltas = new Map();
  const momentViews = [];

  for (const e of events) {
    if (!e || !e.key) continue;
    const signal = signalFor(e);
    for (const interest of (e.interests || []).slice(0, 3)) scores[interest] = clamp((scores[interest] || 0) + signal);
    if (e.channel) channelScores[e.channel] = clamp((channelScores[e.channel] || 0) + signal);
    seen[e.key] = nowIso;
    if (e.notForMe || e.hidden || e.reported) hidden[e.key] = true;
    if (e.hideChannel && e.channel) hiddenChannels.add(e.channel);

    if (e.kind === 'youtube') {
      const id = e.key.replace(/^yt:/, '');
      const d = clipDeltas.get(id) || { impressions: 0, watchMs: 0, completes: 0, skips: 0, likes: 0, hides: 0, reports: 0, unplayable: 0 };
      d.impressions++;
      d.watchMs += Math.max(0, Math.min(e.watchedMs || 0, 10 * 60 * 1000));
      if (e.completed) d.completes++;
      if (isFastSkip(e)) d.skips++;
      if (e.liked) d.likes++;
      if (e.notForMe || e.hidden) d.hides++;
      if (e.reported) d.reports++;
      if (e.unplayable) d.unplayable++;
      clipDeltas.set(id, d);
    } else if (e.kind === 'moment' && (e.dwellMs || 0) >= FAST_SKIP_MS) {
      momentViews.push(e.key.replace(/^m:/, ''));
    }
  }

  // Keep the newest seen marks (the full history lives in the event batches)
  const seenEntries = Object.entries(seen).sort((a, b) => b[1].localeCompare(a[1])).slice(0, MAX_SEEN);
  return {
    profile: {
      scores, channelScores,
      seen: Object.fromEntries(seenEntries),
      hidden,
      hiddenChannels: [...hiddenChannels].slice(-500),
      eventCount: (profile.eventCount || 0) + events.length,
      scoresAt: nowIso
    },
    clipDeltas,
    momentViews
  };
}

module.exports = { foldEvents, signalFor, isFastSkip, decayed, HALF_LIFE_DAYS, FAST_SKIP_MS, MAX_SEEN };
