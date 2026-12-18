// backend/controllers/tasks/favvyController.js
//
// Daily: Favvy, FavCircles' own account, saves one publicly shared Charlotte
// place (services/favvy/dailyAction). Once a day at most, however often it is
// called. `?dryRun=1` answers with what she would save, writing nothing.
const { scheduledTask } = require('../../middleware/scheduledTask');
const favvy = require('../../services/favvy/dailyAction');

exports.daily = scheduledTask({
  name: 'favvy-daily', log: '🌵 Favvy daily action triggered via API', failure: 'Favvy daily action failed',
  run: async (req) => ({
    message: 'Favvy daily action done',
    ...(await favvy.runDaily({ dryRun: ['1', 'true'].includes(String((req.query || {}).dryRun || '')) }))
  })
});
