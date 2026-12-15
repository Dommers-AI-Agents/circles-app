// backend/services/reels/youtubeDataApi.js — the YouTube Data API v3 calls
// Reels for You makes (2026-12-15). Only two: search (100 quota units) and
// videos.list (1 unit per up to 50 ids). The free quota is 10,000 units a
// day; a QuotaLedger stops a run at its budget so the import never spills.
// The key (YOUTUBE_API_KEY) is restricted to this API and lives only in the
// server's environment.
const { ServiceError } = require('../../utils/serviceError');

const BASE = 'https://www.googleapis.com/youtube/v3';
const COST = Object.freeze({ search: 100, list: 1 });

class QuotaLedger {
  constructor(budget) {
    this.budget = budget;
    this.used = 0;
  }

  canSpend(units) { return this.used + units <= this.budget; }

  spend(units) {
    if (!this.canSpend(units)) {
      throw new ServiceError(429, 'youtube_quota', `YouTube quota budget of ${this.budget} units reached`);
    }
    this.used += units;
  }
}

function makeYouTubeClient({ key = process.env.YOUTUBE_API_KEY, fetchImpl = fetch, ledger = new QuotaLedger(5000) } = {}) {
  if (!key) throw new ServiceError(503, 'youtube_key_missing', 'YOUTUBE_API_KEY is not set');

  async function get(path, params) {
    const url = `${BASE}/${path}?${new URLSearchParams({ ...params, key })}`;
    const res = await fetchImpl(url);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reason = body && body.error && body.error.errors && body.error.errors[0] && body.error.errors[0].reason;
      if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') {
        throw new ServiceError(429, 'youtube_quota', 'YouTube daily quota exceeded');
      }
      throw new ServiceError(502, 'youtube_error', `YouTube ${path} ${res.status}: ${reason || 'error'}`);
    }
    return body;
  }

  return {
    ledger,

    /** Short, embeddable, safe-search video ids for a query. */
    async searchVideoIds(query, { order = 'relevance', publishedAfter = null, maxResults = 25 } = {}) {
      ledger.spend(COST.search);
      const params = {
        part: 'id', type: 'video', q: query, maxResults: String(maxResults),
        videoDuration: 'short', videoEmbeddable: 'true', videoSyndicated: 'true',
        safeSearch: 'strict', relevanceLanguage: 'en', regionCode: 'US', order
      };
      if (publishedAfter) params.publishedAfter = publishedAfter;
      const body = await get('search', params);
      return (body.items || []).map((i) => i.id && i.id.videoId).filter(Boolean);
    },

    /** Full details for up to any number of ids (50 per call, 1 unit each). */
    async listVideos(ids) {
      const out = [];
      for (let i = 0; i < ids.length; i += 50) {
        ledger.spend(COST.list);
        const body = await get('videos', {
          part: 'snippet,contentDetails,status,statistics',
          id: ids.slice(i, i + 50).join(','),
          maxResults: '50'
        });
        out.push(...(body.items || []));
      }
      return out;
    }
  };
}

module.exports = { makeYouTubeClient, QuotaLedger, COST };
