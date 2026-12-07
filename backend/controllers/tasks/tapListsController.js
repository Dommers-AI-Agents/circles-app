// Fridays 8:23 AM ET: check each configured venue's public tap list
// (config/tapListSources.js) and write only what changed, so "on tap now" is
// right for the weekend (Wes, 2026-12-07). An unchanged page costs one read.
// ?dryRun=1 reports the diff without writing; ?force=1 diffs even when the
// fingerprint matches.
const { scheduledTask } = require('../../middleware/scheduledTask');
const { syncAllTapLists } = require('../../services/beer/tapListSync');

exports.sync = scheduledTask({
  name: 'tap-lists-sync',
  log: '🍺 Checking venue tap lists',
  failure: 'Tap list sync failed',
  run: async (req) => ({
    results: await syncAllTapLists({
      dryRun: req.query.dryRun === '1',
      force: req.query.force === '1'
    })
  })
});
