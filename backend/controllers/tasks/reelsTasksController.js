// Reels for You upkeep (2026-12-15). Nightly 2:17 AM ET: the YouTube import
// (services/reels/reelIngestService). Sundays 3:41 AM ET: the 30-day
// recheck YouTube's terms require. ?dryRun=1 reports without writing;
// ?maxSearches=N caps tonight's searches (default 60 = ~6,200 of the free
// 10,000 daily units; 10 launch cities since 2026-12-17). Off with REELS_INGEST_ENABLED=0 or no key.
const { scheduledTask } = require('../../middleware/scheduledTask');
const flags = require('../../config/flags');

const bounded = (value, fallback, max) => {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
};

exports.ingest = scheduledTask({
  name: 'reels-ingest',
  log: '🎬 Importing Reels for You clips',
  failure: 'Reels import failed',
  run: async (req) => {
    if (!flags.reelsIngest()) return { skipped: 'disabled' };
    const { ingest } = require('../../services/reels/reelIngestService');
    const dryRun = req.query.dryRun === '1';
    // The job has 10 minutes (Cloud Scheduler 590 s, the server 600 s): searching
    // gets the first 4, tagging stops at 6.5, linking venues stops at 8.5, so the answer always goes out
    const started = Date.now();
    const report = await ingest({ dryRun, maxSearches: bounded(req.query.maxSearches, 60, 80), searchUntilMs: started + 4 * 60 * 1000,
      tagUntilMs: started + 6.5 * 60 * 1000 });
    // Then give tonight's clips (and any still waiting) their place
    let venues = null;
    try {
      venues = await require('../../services/reels/reelVenueLinker').linkUnlinkedClips({ dryRun, limit: bounded(req.query.venueLimit, 60, 200), untilMs: started + 8.5 * 60 * 1000 });
    } catch (error) {
      venues = { error: error.message };
    }
    // Keeping an eye on it (Wes, 2026-12-17): a stale or thin catalog tells
    // the admin, at most once every three days
    try {
      const { healthWarnings } = require('../../services/reels/reelCatalog');
      const health = (venues && venues.catalog && venues.catalog.health) || (report.catalog && report.catalog.health);
      const warnings = health && !dryRun ? healthWarnings(health) : [];
      if (warnings.length) {
        await require('../../services/adminAlerts').alertAdmin({
          key: 'reels-catalog-stale', title: 'Reels for You needs a look', body: warnings.join(' '),
          minIntervalMs: 3 * 24 * 60 * 60 * 1000
        });
      }
      report.warnings = warnings;
    } catch (error) {
      report.warnings = [`health check failed: ${error.message}`];
    }
    return { report, venues };
  }
});

exports.recheck = scheduledTask({
  name: 'reels-recheck',
  log: '🎬 Rechecking Reels for You clips',
  failure: 'Reels recheck failed',
  run: async (req) => {
    if (!flags.reelsIngest()) return { skipped: 'disabled' };
    const { recheck } = require('../../services/reels/reelRecheckService');
    return { report: await recheck({ dryRun: req.query.dryRun === '1' }) };
  }
});
