// backend/services/health/healthSignals.js — when a parent's ring numbers
// are worth a heads-up to their How Are You team. Pure (tested).
//
// Wes (2026-12-11): heads-ups yes, "but not daily notifications". So:
// - every rule compares the person with THEIR OWN usual (median of up to the
//   14 days before), never with population norms, and needs 5+ days of history;
// - a kind fires at most once in 3 days (KIND_COOLDOWN_DAYS);
// - the team gets at most one heads-up a day, naming everything that's off.
// Plain words only: this is "worth a call", never a diagnosis.

const MIN_HISTORY = 5;
const BASELINE_DAYS = 14;
const KIND_COOLDOWN_DAYS = 3;

const median = (xs) => {
  const v = xs.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

/** Usual values from the days before `dayKey` (`days` = [{day, …}] any order). */
function baseline(days, dayKey, field) {
  const before = days.filter((d) => d.day < dayKey).sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, BASELINE_DAYS);
  const values = before.map((d) => d[field]).filter((v) => typeof v === 'number');
  return values.length >= MIN_HISTORY ? median(values) : null;
}

const hours = (m) => `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, '0')}m`;

/**
 * Signals for `dayKey` (the morning of). `now` + `localHour` decide whether a
 * missing night counts yet (not before 11 a.m. their time). `hasRing` = an
 * Oura connection is syncing (a missing night means the ring wasn't worn).
 * Returns [{ kind, text }].
 */
function signalsFor(days, dayKey, { localHour = 12, hasRing = false } = {}) {
  const byDay = new Map(days.map((d) => [d.day, d]));
  const today = byDay.get(dayKey) || null;
  const out = [];

  const wornRecently = days.filter((d) => d.day < dayKey && d.sleepMinutes != null).length >= MIN_HISTORY;
  // Any of last night's numbers means the ring was worn
  const nightSeen = today && (today.sleepMinutes != null || today.sleepScore != null || today.readinessScore != null);
  if (hasRing && localHour >= 11 && wornRecently && !nightSeen) {
    out.push({ kind: 'no_data', text: 'No ring data from last night — it may not have been worn or charged' });
  }
  if (!today) return out;

  const sleepUsual = baseline(days, dayKey, 'sleepScore');
  if (today.sleepScore != null && sleepUsual != null && today.sleepScore <= 60 && today.sleepScore <= sleepUsual - 15) {
    out.push({ kind: 'low_sleep', text: `Rough night: sleep score ${today.sleepScore} (usually ${Math.round(sleepUsual)})` });
  } else {
    const minutesUsual = baseline(days, dayKey, 'sleepMinutes');
    if (today.sleepMinutes != null && minutesUsual != null && today.sleepMinutes < minutesUsual * 0.65 && today.sleepMinutes < 330) {
      out.push({ kind: 'low_sleep', text: `Short night: ${hours(today.sleepMinutes)} of sleep (usually ${hours(minutesUsual)})` });
    }
  }

  const readyUsual = baseline(days, dayKey, 'readinessScore');
  if (today.readinessScore != null && readyUsual != null && today.readinessScore <= 55 && today.readinessScore <= readyUsual - 15) {
    out.push({ kind: 'low_readiness', text: `Low readiness: ${today.readinessScore} (usually ${Math.round(readyUsual)})` });
  }

  // Resting heart rate up two nights running (one night is often just a late meal)
  const hrField = today.lowestHeartRate != null ? 'lowestHeartRate' : 'restingHeartRate';
  const hrUsual = baseline(days, dayKey, hrField);
  const prevKey = [...byDay.keys()].filter((k) => k < dayKey).sort().pop();
  const prev = prevKey ? byDay.get(prevKey) : null;
  const prevHrUsual = prev ? baseline(days, prev.day, hrField) : null;
  if (hrUsual != null && today[hrField] != null && today[hrField] >= hrUsual + 7
      && prev && prev[hrField] != null && prevHrUsual != null && prev[hrField] >= prevHrUsual + 7) {
    out.push({ kind: 'heart_rate', text: `Resting heart rate up two nights: ${Math.round(today[hrField])} bpm (usually ${Math.round(hrUsual)})` });
  }

  if (today.temperatureDeviation != null && today.temperatureDeviation >= 1.0) {
    out.push({ kind: 'temperature', text: `Body temperature up ${today.temperatureDeviation.toFixed(1)}°C from usual` });
  }

  if (today.spo2 != null && today.spo2 < 92) {
    out.push({ kind: 'spo2', text: `Blood oxygen averaged ${Math.round(today.spo2)}% overnight` });
  }

  // Steps are a full-day number: judge YESTERDAY, which is finished
  if (prev && prev.steps != null) {
    const stepsUsual = baseline(days, prev.day, 'steps');
    if (stepsUsual != null && stepsUsual >= 1500 && prev.steps < stepsUsual * 0.35) {
      out.push({ kind: 'quiet_day', text: `Very quiet day yesterday: ${prev.steps.toLocaleString('en-US')} steps (usually ${Math.round(stepsUsual).toLocaleString('en-US')})` });
    }
  }
  return out;
}

/**
 * What to send now: drops kinds sent in the last KIND_COOLDOWN_DAYS and
 * nothing at all when the team already heard today. `history` = [{dayKey, kinds}].
 */
function headsUp(signals, history, dayKey) {
  if (!signals.length) return null;
  if (history.some((h) => h.dayKey === dayKey)) return null;
  const cutoff = new Date(`${dayKey}T12:00:00Z`).getTime() - KIND_COOLDOWN_DAYS * 86400000;
  const recent = new Set(history.filter((h) => new Date(`${h.dayKey}T12:00:00Z`).getTime() > cutoff).flatMap((h) => h.kinds || []));
  const fresh = signals.filter((s) => !recent.has(s.kind));
  return fresh.length ? fresh : null;
}

module.exports = { signalsFor, headsUp, baseline, median, MIN_HISTORY, KIND_COOLDOWN_DAYS };
