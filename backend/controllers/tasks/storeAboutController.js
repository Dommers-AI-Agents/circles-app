// backend/controllers/tasks/storeAboutController.js
//
// Nightly: stores without an owner-written About get their story from their
// own website, once (services/storeAboutImport; Wes, 2026-12-10). Idempotent:
// a store with a story, or checked in the last 60 days, is skipped.
// ?limit= caps how many stores are read per run (default 20).
const { scheduledTask } = require('../../middleware/scheduledTask');
const { importMissing } = require('../../services/storeAboutImport');

exports.importAbouts = scheduledTask({
  name: 'store-about-import', log: '📖 Store About import triggered via API', failure: 'Store About import failed',
  run: async (req) => {
    if (process.env.STORE_ABOUT_FILL === '0') return { message: 'Store About fill is off', checked: 0 };
    const limit = Math.max(1, Math.min(parseInt(req.query.limit, 10) || 20, 100));
    const result = await importMissing({ limit });
    return { message: 'Store About import completed', ...result, results: result.results.map(({ text, ...r }) => r) };
  }
});
