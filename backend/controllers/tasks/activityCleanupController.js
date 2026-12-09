// backend/controllers/tasks/activityCleanupController.js
//
// Daily: drop "recent activity" entries older than a day from connection
// records. This used to run inside every server instance 10 seconds after it
// started, so a scale-out meant one whole-collection scan per new instance
// (capacity audit, 2026-12-09). Once a day, from one place, in pages.
const { scheduledTask } = require('../../middleware/scheduledTask');
const activityStats = require('../../services/activity/stats');

exports.cleanup = scheduledTask({
  name: 'activity-cleanup', log: '🧹 Activity cleanup triggered via API', failure: 'Failed to clean up old activity',
  run: async () => {
    const result = await activityStats.cleanupOldActivity(1);
    return { message: 'Old activity cleaned up', ...result };
  }
});
