// backend/services/reels/reelClipParser.js — pure helpers for YouTube
// videos.list results (Reels for You, 2026-12-15).

/** "PT1M5S" → 65. Null when unreadable. */
function parseIsoDuration(text) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(String(text || ''));
  if (!m) return null;
  const [, d, h, min, s] = m;
  return (Number(d || 0) * 86400) + (Number(h || 0) * 3600) + (Number(min || 0) * 60) + Math.round(Number(s || 0));
}

const MIN_SECONDS = 5;
const MAX_SECONDS = 90;

/**
 * Whether a videos.list item can be a reel, and why not.
 * Embeddable, public, 5–90 s, not age-restricted, not live, not blocked in the US.
 */
function eligibility(video) {
  if (!video || !video.id) return { ok: false, reason: 'missing' };
  const status = video.status || {};
  const details = video.contentDetails || {};
  const snippet = video.snippet || {};
  if (status.privacyStatus !== 'public') return { ok: false, reason: 'not_public' };
  if (status.embeddable === false) return { ok: false, reason: 'not_embeddable' };
  if (status.uploadStatus && status.uploadStatus !== 'processed') return { ok: false, reason: 'not_processed' };
  if (snippet.liveBroadcastContent && snippet.liveBroadcastContent !== 'none') return { ok: false, reason: 'live' };
  if (details.contentRating && details.contentRating.ytRating === 'ytAgeRestricted') return { ok: false, reason: 'age_restricted' };
  const blocked = details.regionRestriction && details.regionRestriction.blocked;
  const allowed = details.regionRestriction && details.regionRestriction.allowed;
  if ((Array.isArray(blocked) && blocked.includes('US')) || (Array.isArray(allowed) && !allowed.includes('US'))) {
    return { ok: false, reason: 'region' };
  }
  const seconds = parseIsoDuration(details.duration);
  if (seconds === null || seconds < MIN_SECONDS || seconds > MAX_SECONDS) return { ok: false, reason: 'length' };
  return { ok: true, seconds };
}

/**
 * Clip quality 0…1 from YouTube's own numbers: like rate (smoothed so a clip
 * with 3 views and 1 like doesn't top the list) and reach (log of views).
 * Our viewers' completion rate is blended in later from clip stats.
 */
function youtubeQuality({ views = 0, likes = 0 } = {}) {
  const v = Math.max(0, Number(views) || 0);
  const l = Math.max(0, Number(likes) || 0);
  const likeRate = (l + 20) / (v + 1000);               // prior: 2%, worth 1,000 views
  const likeScore = Math.min(1, likeRate / 0.06);       // 6% likes = top marks
  const reachScore = Math.min(1, Math.log10(v + 1) / 6); // 1M views = top marks
  return Math.round((0.6 * likeScore + 0.4 * reachScore) * 1000) / 1000;
}

/** The fields a clip keeps from a videos.list item. */
function clipFields(video, seconds) {
  const s = video.snippet || {};
  const st = video.statistics || {};
  const yt = { views: Number(st.viewCount || 0), likes: Number(st.likeCount || 0), comments: Number(st.commentCount || 0) };
  return {
    videoId: video.id,
    title: String(s.title || '').slice(0, 200),
    description: String(s.description || '').slice(0, 1000),
    channelId: s.channelId || null,
    channelTitle: String(s.channelTitle || '').slice(0, 100),
    publishedAt: s.publishedAt || null,
    durationSec: seconds,
    youtubeCategoryId: s.categoryId || null,
    tags: Array.isArray(s.tags) ? s.tags.slice(0, 15) : [],
    yt,
    youtubeQuality: youtubeQuality(yt)
  };
}

/** YouTube sends titles HTML-escaped in search results; videos.list doesn't, but be safe. */
function unescapeHtml(text) {
  return String(text || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

module.exports = { parseIsoDuration, eligibility, youtubeQuality, clipFields, unescapeHtml, MIN_SECONDS, MAX_SECONDS };
