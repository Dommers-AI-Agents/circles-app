// backend/controllers/tasks/posTokenRefreshController.js
//
// Daily: stores' Square tokens are refreshed before they expire
// (services/payments/orderPayments.refreshTokens).
const { scheduledTask } = require('../../middleware/scheduledTask');
const orderPayments = require('../../services/payments/orderPayments');

exports.refresh = scheduledTask({
  name: 'pos-token-refresh', log: '💳 POS token refresh triggered via API', failure: 'Failed to refresh POS tokens',
  run: async () => ({ message: 'POS tokens checked', ...(await orderPayments.refreshTokens()) })
});
