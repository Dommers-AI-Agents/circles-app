// backend/services/health/healthDays.js — one day of a person's health,
// merged from their Oura ring and Apple Health. Pure (tested).
//
// A day is keyed by the morning you wake up: Oura files last night's sleep
// under today's `day`, Apple Health uploads follow the same rule. Oura's
// numbers win where both sources have one (it's the ring on the finger);
// Apple Health fills what Oura lacks (or everything, without a ring).

const FIELDS = [
  'sleepScore', 'readinessScore', 'activityScore',
  'sleepMinutes', 'deepMinutes', 'remMinutes', 'lightMinutes', 'awakeMinutes', 'efficiency',
  'bedtimeStart', 'bedtimeEnd', 'lowestHeartRate', 'averageHeartRate', 'restingHeartRate', 'averageHrv',
  'temperatureDeviation', 'spo2', 'breathingIndex', 'respiratoryRate',
  'steps', 'activeCalories', 'nonWearMinutes'
];

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const mins = (seconds) => (num(seconds) == null ? null : Math.round(seconds / 60));

/**
 * Oura's collections for a date range → { 'YYYY-MM-DD': day fields }.
 * `sleep` has one row per sleep period; the main one (long_sleep, else the
 * longest) describes the night.
 */
function fromOura({ dailySleep = [], dailyReadiness = [], dailyActivity = [], sleep = [], dailySpo2 = [] }) {
  const days = {};
  const day = (d) => (days[d] = days[d] || {});
  for (const r of dailySleep) if (r && r.day) day(r.day).sleepScore = num(r.score);
  for (const r of dailyReadiness) {
    if (!r || !r.day) continue;
    Object.assign(day(r.day), { readinessScore: num(r.score), temperatureDeviation: num(r.temperature_deviation) });
  }
  for (const r of dailyActivity) {
    if (!r || !r.day) continue;
    Object.assign(day(r.day), {
      activityScore: num(r.score), steps: num(r.steps), activeCalories: num(r.active_calories), nonWearMinutes: mins(r.non_wear_time)
    });
  }
  for (const r of dailySpo2) {
    if (!r || !r.day) continue;
    Object.assign(day(r.day), {
      spo2: num(r.spo2_percentage && r.spo2_percentage.average),
      breathingIndex: num(r.breathing_disturbance_index)
    });
  }
  const mainSleep = {};
  for (const p of sleep) {
    if (!p || !p.day || p.type === 'deleted' || p.type === 'rest') continue;
    const best = mainSleep[p.day];
    const rank = (x) => (x.type === 'long_sleep' ? 1e9 : 0) + (x.total_sleep_duration || 0);
    if (!best || rank(p) > rank(best)) mainSleep[p.day] = p;
  }
  for (const [d, p] of Object.entries(mainSleep)) {
    Object.assign(day(d), {
      sleepMinutes: mins(p.total_sleep_duration), deepMinutes: mins(p.deep_sleep_duration), remMinutes: mins(p.rem_sleep_duration),
      lightMinutes: mins(p.light_sleep_duration), awakeMinutes: mins(p.awake_time), efficiency: num(p.efficiency),
      bedtimeStart: p.bedtime_start || null, bedtimeEnd: p.bedtime_end || null,
      lowestHeartRate: num(p.lowest_heart_rate), averageHeartRate: num(p.average_heart_rate), averageHrv: num(p.average_hrv),
      respiratoryRate: num(p.average_breath)
    });
  }
  return days;
}

/** A phone's Apple Health day, validated: only known fields, sane ranges. */
function fromAppleHealth(input) {
  if (!input || typeof input !== 'object' || !/^\d{4}-\d{2}-\d{2}$/.test(String(input.day || ''))) return null;
  const limits = {
    sleepMinutes: [0, 1440], deepMinutes: [0, 1440], remMinutes: [0, 1440], lightMinutes: [0, 1440], awakeMinutes: [0, 1440],
    restingHeartRate: [20, 220], averageHeartRate: [20, 220], lowestHeartRate: [20, 220], averageHrv: [1, 400],
    steps: [0, 200000], activeCalories: [0, 20000], spo2: [50, 100], respiratoryRate: [4, 60]
  };
  const out = {};
  for (const [k, [lo, hi]] of Object.entries(limits)) {
    const v = num(input[k]);
    if (v != null && v >= lo && v <= hi) out[k] = Math.round(v * 10) / 10;
  }
  for (const k of ['bedtimeStart', 'bedtimeEnd']) if (typeof input[k] === 'string' && input[k].length < 40) out[k] = input[k];
  return { day: input.day, fields: out };
}

/** The stored day: Oura first, Apple Health filling gaps. */
function merge(oura = {}, health = {}) {
  const out = {};
  for (const k of FIELDS) {
    const v = oura[k] != null ? oura[k] : health[k];
    if (v != null) out[k] = v;
  }
  return out;
}

module.exports = { FIELDS, fromOura, fromAppleHealth, merge };
