// backend/controllers/tasks/searchIndexController.js
//
// Every 6 hours: venues' search fields brought up to date (name tokens with
// initials and nicknames, what-it-is tokens) — services/search/searchIndexRefresh.
const { scheduledTask } = require('../../middleware/scheduledTask');
const searchIndexRefresh = require('../../services/search/searchIndexRefresh');

exports.refresh = scheduledTask({
  name: 'search-index-refresh', log: '🔎 Search index refresh triggered via API', failure: 'Failed to refresh the search index',
  run: async () => ({ message: 'Search index refreshed', ...(await searchIndexRefresh.sweep()) })
});
