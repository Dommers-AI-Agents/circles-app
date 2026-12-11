// Hourly: pull each connected Oura ring (data older than ~an hour) and send
// any heads-up its numbers call for (at most one a day per check-in).
const { scheduledTask } = require('../../middleware/scheduledTask');
const { syncAll } = require('../../services/health/healthService');

exports.sync = scheduledTask({
  name: 'health-sync',
  log: '💍 Syncing Oura rings',
  failure: 'Health sync failed',
  run: async () => ({ result: await syncAll() })
});
