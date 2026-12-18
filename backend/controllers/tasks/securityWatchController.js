// backend/controllers/tasks/securityWatchController.js
//
// The security watchdog's hourly check (services/securityWatch; Wes,
// 2026-12-18). Every hour: a burst of one kind of refusal from one source in
// the last hour alerts the admin. Once a day (the 13:00 UTC run, morning in
// Charlotte): the nightly account check, then the day's report. A quiet day
// sends nothing, except on Monday, when "all quiet" says the watchdog is
// still awake.
const { scheduledTask } = require('../../middleware/scheduledTask');
const { getFirestore, getAuth } = require('../../config/firebase');
const watch = require('../../services/securityWatch');
const rules = require('../../services/securityWatch/rules');
const { scanAccounts } = require('../../services/securityWatch/accountScan');
const { alertAdmin } = require('../../services/adminAlerts');

const DAILY_HOUR_UTC = 13;

exports.run = scheduledTask({
  name: 'security-watch', log: '🛡️ Security watch triggered via API', failure: 'Security watch failed',
  run: async (req) => {
    const db = getFirestore();
    const now = Date.now();
    const out = { bursts: 0, daily: false };

    const lastHour = rules.summarize(await watch.eventsSince(db, now - rules.HOUR_MS));
    const found = rules.bursts(lastHour);
    out.bursts = found.length;
    for (const burst of found) {
      const rule = rules.KINDS[burst.kind];
      await alertAdmin({
        key: `security_burst_${burst.kind}`,
        title: `Security: ${burst.count} in an hour from ${burst.source}`,
        body: `${burst.count} × ${rule.label}\n${rule.meaning}\n\nSource: ${burst.source}`,
        minIntervalMs: 3 * rules.HOUR_MS
      });
    }

    const forced = req && req.query && req.query.daily === '1';
    if (new Date(now).getUTCHours() === DAILY_HOUR_UTC || forced) {
      out.daily = true;
      const scan = await scanAccounts({ db, auth: getAuth() });
      out.scan = { new: scan.findings.length, standing: scan.standing, ...scan.checked };
      if (scan.findings.length) {
        watch.note('account_scan_finding', { detail: Object.fromEntries(scan.findings.slice(0, 10).map((text, i) => [`finding ${i + 1}`, text])) });
      }
      const day = rules.summarize(await watch.eventsSince(db, now - 24 * rules.HOUR_MS));
      out.events = day.total;
      const monday = new Date(now).getUTCDay() === 1;
      if (day.total > 0 || scan.findings.length > 0 || monday || forced) {
        const quiet = day.total === 0 && scan.findings.length === 0;
        await alertAdmin({
          key: 'security_daily_report',
          title: quiet ? 'Security watch: all quiet' : `Security watch: ${day.total} event${day.total === 1 ? '' : 's'} in the last day`,
          body: rules.reportText(day, { findings: scan.findings })
            + `\n\nChecked ${scan.checked.users} accounts and ${scan.checked.stores} stores${scan.standing > scan.findings.length ? `; ${scan.standing - scan.findings.length} earlier finding(s) still stand` : ''}.`,
          minIntervalMs: 0,
          // The report is for reading: an email. Urgent events already pushed.
          push: !quiet
        });
      }
    }
    return out;
  }
});
