// backend/controllers/tasks/firstPlaceNudgeController.js
//
// Daily: the "Your first place" email to people who signed up 18 hours to
// 7 days ago and still have an empty map (services/firstPlaceNudge; Wes,
// 2026-12-11). Once per person. FIRST_PLACE_EMAIL=0 stops it.
const { scheduledTask } = require('../../middleware/scheduledTask');
const firstPlaceNudge = require('../../services/firstPlaceNudge');

exports.send = scheduledTask({
  name: 'first-place-nudge', log: '📍 First place email triggered via API', failure: 'First place email failed',
  run: async () => {
    if (process.env.FIRST_PLACE_EMAIL === '0') return { message: 'First place email is off', sent: 0 };
    const result = await firstPlaceNudge.run();
    return { message: 'First place email completed', checked: result.checked, sent: result.sent, stoppedEarly: result.stoppedEarly,
      skipped: result.results.filter((r) => !r.sent).reduce((acc, r) => { acc[r.reason] = (acc[r.reason] || 0) + 1; return acc; }, {}) };
  }
});
