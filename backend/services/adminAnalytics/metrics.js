// backend/services/adminAnalytics/metrics.js
//
// Pure aggregations for the admin dashboard. Every function takes plain
// arrays (already fetched) and `now`, so the numbers are unit-testable and
// the loader can change without touching the math.
const DAY = 24 * 60 * 60 * 1000;

/** Any date shape Firestore hands back → Date, or null. */
const toDate = (v) => {
  if (!v) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v.toDate === 'function') return v.toDate();
  if (typeof v._seconds === 'number') return new Date(v._seconds * 1000);
  if (typeof v === 'number') return new Date(v);
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

const dayKey = (d) => d.toISOString().slice(0, 10);

/** Every day key from `from` to `to` inclusive (UTC days). */
const daysBetween = (from, to) => {
  const out = [];
  const start = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  for (let t = start.getTime(); t <= to.getTime(); t += DAY) out.push(dayKey(new Date(t)));
  return out;
};

/** Count of items per day over [from, to]: [{ day, count }]. */
const perDay = (items, dateOf, from, to) => {
  const counts = new Map(daysBetween(from, to).map((d) => [d, 0]));
  for (const item of items) {
    const d = toDate(dateOf(item));
    if (!d || d < from || d > to) continue;
    const key = dayKey(d);
    if (counts.has(key)) counts.set(key, counts.get(key) + 1);
  }
  return [...counts].map(([day, count]) => ({ day, count }));
};

/** The latest sign of life we have for a user. */
const lastSeen = (user) => {
  const dates = [user.lastActive, user.lastAppOpenAt, user.lastLogin].map(toDate).filter(Boolean);
  return dates.length ? new Date(Math.max(...dates.map((d) => d.getTime()))) : null;
};

/** Daily / weekly / monthly active users as of `now`. */
const activeCounts = (users, now = new Date()) => {
  const within = (days) => users.filter((u) => {
    const seen = lastSeen(u);
    return seen && now - seen <= days * DAY;
  }).length;
  return { dau: within(1), wau: within(7), mau: within(30) };
};

/**
 * Funnel for users who signed up in [from, to]. `counts` maps userId →
 * { places, connections }.
 */
const funnel = (users, counts, from, to) => {
  const cohort = users.filter((u) => {
    const c = toDate(u.createdAt);
    return c && c >= from && c <= to;
  });
  const c = (u) => counts.get(u.id) || { places: 0, connections: 0 };
  return [
    { step: 'Signed up', count: cohort.length },
    { step: 'Finished onboarding', count: cohort.filter((u) => u.onboardingCompleted === true).length },
    { step: 'Saved a place', count: cohort.filter((u) => c(u).places >= 1).length },
    { step: 'Saved 5+ places', count: cohort.filter((u) => c(u).places >= 5).length },
    { step: 'Made a connection', count: cohort.filter((u) => c(u).connections >= 1).length }
  ];
};

/** Monday-start week key for a date (UTC). */
const weekKey = (d) => {
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return dayKey(new Date(d.getTime() - day * DAY));
};

/**
 * Weekly retention: for each signup week, the share of that week's signups
 * active in each later week. `activityByUser` maps userId → [Date...].
 * Returns [{ week, size, weeks: [pct week0, pct week1, ...] }] newest last.
 */
const retention = (users, activityByUser, now = new Date(), maxWeeks = 8) => {
  const cohorts = new Map();
  for (const u of users) {
    const created = toDate(u.createdAt);
    if (!created || now - created > maxWeeks * 7 * DAY) continue;
    const key = weekKey(created);
    if (!cohorts.has(key)) cohorts.set(key, []);
    cohorts.get(key).push(u);
  }
  const out = [];
  for (const [week, members] of [...cohorts].sort()) {
    const start = new Date(`${week}T00:00:00Z`);
    const elapsed = Math.floor((now - start) / (7 * DAY));
    const weeks = [];
    for (let w = 0; w <= Math.min(elapsed, maxWeeks - 1); w++) {
      const lo = start.getTime() + w * 7 * DAY;
      const hi = lo + 7 * DAY;
      const active = members.filter((m) => (activityByUser.get(m.id) || []).some((d) => d.getTime() >= lo && d.getTime() < hi)).length;
      weeks.push(Math.round((active / members.length) * 100));
    }
    out.push({ week, size: members.length, weeks });
  }
  return out;
};

/** Postcards: sales by month, refunds subtracted, failed/canceled ignored. */
const postcardMoney = (orders) => {
  const byMonth = new Map();
  let count = 0; let grossCents = 0; let refundedCents = 0;
  for (const o of orders) {
    const status = String(o.status || '');
    if (['canceled', 'cancelled', 'failed', 'pending_payment', 'requires_payment'].includes(status)) continue;
    if (o.complimentary || o.prepaid) continue; // free resends and Fridge Mail cards aren't sales
    const cents = Number(o.amountCents) || 0;
    const created = toDate(o.createdAt);
    const month = created ? created.toISOString().slice(0, 7) : 'unknown';
    const refunded = Boolean(o.refundedAt) || status === 'refunded';
    const row = byMonth.get(month) || { month, orders: 0, grossCents: 0, refundedCents: 0 };
    row.orders++; row.grossCents += cents; if (refunded) row.refundedCents += cents;
    byMonth.set(month, row);
    count++; grossCents += cents; if (refunded) refundedCents += cents;
  }
  return { count, grossCents, refundedCents, netCents: grossCents - refundedCents, byMonth: [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month)) };
};

/** FavCoins ledger by status. */
const coinSummary = (rows) => {
  const out = { pending: 0, confirmed: 0, reversed: 0, claimed: 0, settled: 0, other: 0 };
  for (const r of rows) {
    const coins = Number(r.coins) || 0;
    const s = String(r.status || 'other');
    if (s === 'pending') out.pending += coins;
    else if (s === 'confirmed') out.confirmed += coins;
    else if (s === 'reversed') out.reversed += coins;
    else if (s.startsWith('claim')) out.claimed += coins;
    else if (s === 'settled') out.settled += coins;
    else out.other += coins;
  }
  for (const k of Object.keys(out)) out[k] = Math.round(out[k] * 100) / 100;
  return out;
};

/** Can a push reach them? Mirrors services/emailFallback.pushReachable, as a label. */
const pushState = (user) => {
  const tokens = Array.isArray(user.deviceTokens) ? user.deviceTokens.length : 0;
  const status = user.pushStatus && user.pushStatus.status;
  if (!tokens) return 'no_token';
  if (!status) return 'unknown';
  return ['authorized', 'provisional', 'ephemeral'].includes(status) ? 'on' : 'off';
};

// The home tour, as the person detail shows it (2026-11-12): every bubble in
// order with how often it was shown and what was tapped, plus where they
// stopped. Titles match OnboardingManager.TutorialStep.
const TOUR_STEPS = [
  ['tour_add_places', 'Build Your Map'], ['tour_follow_users', "Explore Other People's Maps"],
  ['tour_view_activity', "See What's New"], ['tour_see_widgets', 'Your Widgets'], ['tour_keep_going', "That's the basics"],
  ['tour_moments', 'Moments'], ['tour_locals', 'Locals'], ['tour_check_in', 'Check In'],
  ['tour_rewards', 'FavCoins and Rewards'], ['tour_notifications', 'Notifications'], ['tour_invite', 'Invite Friends'],
  ['tour_help', 'Help'], ['tour_my_network', 'My Network'], ['tour_messages', 'Messages'], ['tour_profile', 'Profile']
];
const TOUR_ACTION_LABELS = { shown: 'shown', next: 'Next', back: 'Back', skip: 'Skip', learn_more: 'Learn more', video: 'Video', keep_going: 'Keep going', done: 'Done' };

/** @param nextSteps  users/{uid}/private/nextSteps data (or null) */
const tourSummary = (nextSteps) => {
  const tour = (nextSteps && nextSteps.tour) || {};
  const steps = TOUR_STEPS.filter(([id]) => tour[id]).map(([id, title]) => {
    const counts = tour[id] || {};
    const taps = Object.entries(counts).filter(([k, v]) => k !== 'shown' && v > 0).map(([k, v]) => `${TOUR_ACTION_LABELS[k] || k}${v > 1 ? ` ×${v}` : ''}`);
    return { id, title, shown: counts.shown || 0, taps };
  });
  const last = nextSteps && nextSteps.tourLast
    ? { step: nextSteps.tourLast.step, title: (TOUR_STEPS.find(([id]) => id === nextSteps.tourLast.step) || [null, nextSteps.tourLast.step])[1],
      action: TOUR_ACTION_LABELS[nextSteps.tourLast.action] || nextSteps.tourLast.action, at: nextSteps.tourLast.at || null }
    : null;
  return { steps, last };
};

// The first run after signing up in the app (2026-12-11), screen by screen
const FIRST_RUN_STEPS = [
  ['first_name', 'Your name'], ['first_favorite', 'The place you love most'], ['first_favorite_result', 'Who else saved it'],
  ['first_people', 'Your first people'], ['first_location', 'Location'], ['first_photos', 'Places from your photos'],
  ['first_more_places', 'More places like it'], ['first_notifications', 'Notifications']
];
const FIRST_RUN_ACTION_LABELS = { shown: 'shown', done: 'Done', saved: 'Saved a place', saved_popular: 'Saved a popular place',
  searched: 'Searched', skipped: 'Skipped', allowed: 'Allowed', denied: "Didn't allow", followed: 'Followed someone', left: 'Left the app' };

/** @param nextSteps  users/{uid}/private/nextSteps data → the person's first run */
const firstRunSummary = (nextSteps) => {
  const run = (nextSteps && nextSteps.firstRun) || {};
  const steps = FIRST_RUN_STEPS.filter(([id]) => run[id]).map(([id, title]) => {
    const counts = run[id] || {};
    const taps = Object.entries(counts).filter(([k, v]) => k !== 'shown' && v > 0).map(([k, v]) => `${FIRST_RUN_ACTION_LABELS[k] || k}${v > 1 ? ` ×${v}` : ''}`);
    return { id, title, shown: counts.shown || 0, taps };
  });
  const l = nextSteps && nextSteps.firstRunLast;
  const last = l ? { step: l.step, title: (FIRST_RUN_STEPS.find(([id]) => id === l.step) || [null, l.step])[1],
    action: FIRST_RUN_ACTION_LABELS[l.action] || l.action, at: l.at || null } : null;
  return { steps, last };
};

/**
 * New people's first run, for everyone who signed up in [from, to]: how many
 * reached each screen and what they did there. Reads the `firstRun` map on
 * the user doc (latest action per screen). People who signed up before the
 * app reported it have no map and count as "no report". Pure.
 */
const firstRunFunnel = (users, counts, from, to) => {
  const cohort = users.filter((u) => { const c = toDate(u.createdAt); return c && c >= from && c <= to; });
  const has = (u, step, actions) => u.firstRun && u.firstRun[step] && (!actions || actions.includes(u.firstRun[step]));
  const reported = cohort.filter((u) => u.firstRun && Object.keys(u.firstRun).length);
  const placesOf = (u) => (counts.get(u.id) || { places: 0 }).places;
  return {
    signedUp: cohort.length,
    reported: reported.length,
    rows: [
      { step: 'Saw "the place you love most"', count: reported.filter((u) => has(u, 'first_favorite')).length },
      { step: 'Saved their favorite there', count: reported.filter((u) => has(u, 'first_favorite', ['saved', 'saved_popular'])).length },
      { step: 'Skipped it', count: reported.filter((u) => has(u, 'first_favorite', ['skipped'])).length },
      { step: 'Left the app on that screen', count: reported.filter((u) => has(u, 'first_favorite', ['left'])).length },
      { step: 'Allowed location', count: reported.filter((u) => has(u, 'first_location', ['allowed'])).length },
      { step: 'Allowed notifications', count: reported.filter((u) => has(u, 'first_notifications', ['allowed'])).length },
      { step: 'Have 1+ places now', count: reported.filter((u) => placesOf(u) >= 1).length },
      { step: 'Have 3+ places now', count: reported.filter((u) => placesOf(u) >= 3).length }
    ],
    stoppedAt: Object.entries(reported.reduce((acc, u) => {
      const l = u.firstRunLast;
      if (!l || placesOf(u) > 0) return acc;
      const title = (FIRST_RUN_STEPS.find(([id]) => id === l.step) || [null, l.step])[1];
      const key = `${title} · ${FIRST_RUN_ACTION_LABELS[l.action] || l.action}`;
      acc[key] = (acc[key] || 0) + 1; return acc;
    }, {})).map(([where, count]) => ({ where, count })).sort((a, b) => b.count - a.count)
  };
};

/** @param engagement  users/{uid}/private/emailEngagement data (or null) → rows per kind, latest first */
const emailSummary = (engagement) => Object.entries(engagement || {})
  .filter(([k, v]) => k !== 'updatedAt' && v && typeof v === 'object')
  .map(([kind, v]) => ({ kind, clicks: v.clicks || 0, opens: v.opens || 0, lastClickAt: v.lastClickAt || null, lastOpenAt: v.lastOpenAt || null, lastUrl: v.lastUrl || null }))
  .sort((a, b) => String(b.lastClickAt || b.lastOpenAt || '').localeCompare(String(a.lastClickAt || a.lastOpenAt || '')));

// ------------------------------------------------------------ daily activity
// The "Daily activity" tab: one row per local day, real people next to Favvy
// (FavCircles' own account), so a quiet day is visible and her share of the
// feed is never mistaken for people's.
const localDay = (date, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

/**
 * @param {object} data  { users, places, checkIns, moments, activities } as the loader reads them
 * @param {object} opts  { days, now, timeZone, isReal(userId) → bool, houseId, log: [{date, status, name, circleName}] }
 */
const dailyActivity = (data, { days = 7, now = new Date(), timeZone = 'America/New_York', isReal = () => true, houseId = null, log = [] } = {}) => {
  const keys = [];
  for (let i = days - 1; i >= 0; i -= 1) keys.push(localDay(new Date(now.getTime() - i * DAY), timeZone));
  const blank = () => ({ newUsers: 0, placesSaved: 0, checkIns: 0, moments: 0, feedRows: 0, active: new Set(), favvySaves: 0, favvyFeedRows: 0 });
  const byDay = new Map([...new Set(keys)].map((k) => [k, blank()]));
  const each = (items, dateOf, userOf, apply) => {
    for (const item of items || []) {
      const d = toDate(dateOf(item));
      if (!d) continue;
      const row = byDay.get(localDay(d, timeZone));
      if (row) apply(row, userOf(item) == null ? null : String(userOf(item)), item);
    }
  };
  const real = (row, userId, field) => {
    if (!userId || !isReal(userId)) return;
    row[field] += 1;
    row.active.add(userId);
  };
  each(data.users, (u) => u.createdAt, (u) => u.id, (row, id) => { if (isReal(id)) row.newUsers += 1; });
  each(data.places, (p) => p.createdAt, (p) => p.addedBy, (row, id) => {
    if (houseId && id === houseId) row.favvySaves += 1; else real(row, id, 'placesSaved');
  });
  each(data.checkIns, (c) => c.createdAt || c.startTime, (c) => c.userId, (row, id) => real(row, id, 'checkIns'));
  each(data.moments, (v) => v.createdAt, (v) => v.userId, (row, id) => real(row, id, 'moments'));
  each(data.activities, (a) => a.timestamp || a.createdAt, (a) => a.actorId, (row, id) => {
    if (houseId && id === houseId) row.favvyFeedRows += 1; else real(row, id, 'feedRows');
  });
  const logByDay = new Map((log || []).map((e) => [e.date, e]));
  const rows = [...byDay.entries()].map(([day, r]) => {
    const entry = logByDay.get(day) || null;
    return {
      day, newUsers: r.newUsers, activePeople: r.active.size, placesSaved: r.placesSaved, checkIns: r.checkIns,
      moments: r.moments, feedRows: r.feedRows, favvySaves: r.favvySaves, favvyFeedRows: r.favvyFeedRows,
      favvyShare: (r.feedRows + r.favvyFeedRows) > 0 ? r.favvyFeedRows / (r.feedRows + r.favvyFeedRows) : null,
      favvyDid: entry ? (entry.status === 'saved' ? `Saved ${entry.name} to ${entry.circleName}` : entry.status === 'nothing_new' ? 'Nothing new to save' : entry.status) : null
    };
  });
  const totalsOf = (set) => {
    const sum = (field) => set.reduce((n, r) => n + r[field], 0);
    const feed = sum('feedRows');
    const favvyFeed = sum('favvyFeedRows');
    return {
      days: set.length, newUsers: sum('newUsers'), placesSaved: sum('placesSaved'), checkIns: sum('checkIns'), moments: sum('moments'),
      feedRows: feed, favvySaves: sum('favvySaves'), favvyFeedRows: favvyFeed,
      favvyShare: (feed + favvyFeed) > 0 ? favvyFeed / (feed + favvyFeed) : null,
      quietDays: set.filter((r) => r.feedRows === 0).length
    };
  };
  // The week is the last 7 days; the week before it is there to compare against
  return {
    days: rows.length,
    rows,
    totals: totalsOf(rows),
    week: totalsOf(rows.slice(-7)),
    previousWeek: rows.length >= 14 ? totalsOf(rows.slice(-14, -7)) : null
  };
};

module.exports = {
  dailyActivity, localDay,
  DAY, toDate, dayKey, daysBetween, perDay, lastSeen, activeCounts, funnel, weekKey, retention,
  postcardMoney, coinSummary, pushState, tourSummary, emailSummary, TOUR_STEPS, firstRunSummary, firstRunFunnel, FIRST_RUN_STEPS
};
