// backend/services/reels/reelRecheckService.js — weekly upkeep of Reels for
// You clips (2026-12-15). YouTube's terms: details we keep from the API are
// refreshed (or dropped) within 30 days. So every active clip is looked up
// again (1 quota unit per 50): gone, private, no longer embeddable or now
// ineligible → hidden; otherwise its title, channel and numbers refresh.
// Clips our viewers keep failing to play are hidden too. Hidden clips stay in
// `reelClips` (never deleted), just out of the catalog.
const { getFirestore } = require('../../config/firebase');
const { makeYouTubeClient, QuotaLedger } = require('./youtubeDataApi');
const { eligibility, clipFields, unescapeHtml, youtubeQuality } = require('./reelClipParser');
const { rebuildCatalog } = require('./reelCatalog');

const UNPLAYABLE_LIMIT = 5;

/** Our viewers' completion rate nudges YouTube's own quality once there's enough to go on. Pure. */
function blendedQuality(youtubeScore, stats = {}) {
  const shown = stats.impressions || 0;
  if (shown < 20) return youtubeScore;
  const completion = (stats.completes || 0) / shown;
  const skips = (stats.skips || 0) / shown;
  const ours = Math.max(0, Math.min(1, completion * 1.4 - skips * 0.6));
  const weight = Math.min(0.6, shown / 200);
  return Math.round(((1 - weight) * youtubeScore + weight * ours) * 1000) / 1000;
}

async function recheck({ dryRun = false, now = new Date(), db = getFirestore(), youtube = null } = {}) {
  const snap = await db.collection('reelClips').where('status', '==', 'active').get();
  const yt = youtube || makeYouTubeClient({ ledger: new QuotaLedger(Math.ceil(snap.size / 50) + 10) });
  const byId = new Map(snap.docs.map((d) => [d.id, d]));
  const videos = await yt.listVideos([...byId.keys()]);
  const seen = new Map(videos.map((v) => [v.id, v]));
  const report = { dryRun, checked: byId.size, refreshed: 0, hidden: {}, quotaUsed: 0 };
  const nowIso = now.toISOString();
  const writes = [];
  for (const [id, doc] of byId) {
    const data = doc.data();
    const video = seen.get(id);
    let reason = null;
    if (!video) reason = 'gone';
    else {
      const verdict = eligibility(video);
      if (!verdict.ok) reason = verdict.reason;
    }
    if (!reason && (data.stats && data.stats.unplayable >= UNPLAYABLE_LIMIT)) reason = 'unplayable';
    if (reason) {
      report.hidden[reason] = (report.hidden[reason] || 0) + 1;
      writes.push([doc.ref, { status: 'hidden', hiddenReason: reason, hiddenAt: nowIso, lastCheckedAt: nowIso }]);
      continue;
    }
    const fresh = clipFields(video, eligibility(video).seconds);
    report.refreshed++;
    writes.push([doc.ref, {
      title: unescapeHtml(fresh.title), channelTitle: fresh.channelTitle, yt: fresh.yt,
      youtubeQuality: youtubeQuality(fresh.yt),
      quality: blendedQuality(youtubeQuality(fresh.yt), data.stats),
      lastCheckedAt: nowIso
    }]);
  }
  if (!dryRun) {
    for (let i = 0; i < writes.length; i += 400) {
      const batch = db.batch();
      writes.slice(i, i + 400).forEach(([ref, update]) => batch.update(ref, update));
      await batch.commit();
    }
    report.catalog = await rebuildCatalog({ db, now });
  }
  report.quotaUsed = yt.ledger.used;
  return report;
}

module.exports = { recheck, blendedQuality, UNPLAYABLE_LIMIT };
