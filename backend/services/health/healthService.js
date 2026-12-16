// backend/services/health/healthService.js — a How Are You parent's ring and
// Apple Health data, shared with their care team (Wes, 2026-12-11: "connect to
// Oura's own service and apple health … heads ups look fine, but not daily
// notifications … tap … be brought to a dashboard").
//
//   healthConnections/{userId}   oura {connected, tokens sealed, lastSyncAt…}, appleHealth {lastUploadAt}
//   healthDays/{userId_YYYY-MM-DD}  { userId, day, oura{}, health{}, ...merged fields }
//   healthAlerts/{planId_YYYY-MM-DD} one heads-up a day at most { planId, dayKey, kinds, texts }
//
// Consent: the PARENT turns sharing on (carePlans.healthSharing). Until then
// only they see their own numbers. Nothing here posts anywhere else.

const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { getFirestore } = require('../../config/firebase');
const { jwtSecret } = require('../../config/secrets');
const { COLLECTIONS } = require('../../models/FirestoreModels');
const { ServiceError } = require('../../utils/serviceError');
const { localClock, localDateKey } = require('../../utils/localClock');
const box = require('../../utils/secretBox');
const oura = require('./ouraClient');
const { fromOura, fromAppleHealth, merge, FIELDS } = require('./healthDays');
const { signalsFor, headsUp, baseline } = require('./healthSignals');

const CONNECTIONS = 'healthConnections';
const DAYS = 'healthDays';
const ALERTS = 'healthAlerts';
const STATE_PURPOSE = 'oura_connect';
const SYNC_EVERY_MS = 55 * 60 * 1000;
const FIRST_SYNC_DAYS = 30;
const DASHBOARD_DAYS = 30;
const ALERT_PUSH_TYPE = 'care_health_alert';
const SELF_PUSH_TYPE = 'health_note';

const db = () => getFirestore();
const dayKeyMinus = (dayKey, n) => new Date(Date.parse(`${dayKey}T12:00:00Z`) - n * 86400000).toISOString().slice(0, 10);

// MARK: - Connecting Oura

async function startOuraConnect(userId) {
  if (!oura.isConfigured()) throw new ServiceError(503, 'oura_unavailable', 'Connecting Oura isn’t available yet.');
  const jti = crypto.randomUUID();
  await db().collection(CONNECTIONS).doc(userId).set({ ouraPendingJti: jti }, { merge: true });
  const state = jwt.sign({ userId, purpose: STATE_PURPOSE, jti }, jwtSecret(), { expiresIn: '30m' });
  return { url: oura.authorizeUrl(state) };
}

async function finishOuraConnect({ code, state, error }) {
  let claims;
  try {
    claims = jwt.verify(String(state || ''), jwtSecret(), { algorithms: ['HS256'] });
    if (claims.purpose !== STATE_PURPOSE) throw new Error('purpose');
  } catch {
    throw new ServiceError(400, 'connect_expired', 'That sign-in link expired. Start again from How Are You in FavCircles.');
  }
  if (error) throw new ServiceError(400, 'connect_declined', 'Oura wasn’t connected. You can try again any time.');
  const ref = db().collection(CONNECTIONS).doc(claims.userId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().ouraPendingJti !== claims.jti) {
    throw new ServiceError(400, 'connect_used', 'That sign-in link was already used. Start again from How Are You in FavCircles.');
  }
  const tokens = await oura.exchangeCode(String(code || ''));
  await ref.set({
    userId: claims.userId,
    ouraPendingJti: null,
    oura: {
      connected: true,
      accessToken: box.seal(tokens.accessToken),
      refreshToken: box.seal(tokens.refreshToken),
      expiresAt: tokens.expiresAt,
      scope: tokens.scope,
      connectedAt: new Date().toISOString(),
      lastSyncAt: null,
      lastError: null
    }
  }, { merge: true });
  // First pull right away, so the dashboard isn't empty when they go back
  syncOura(claims.userId, { days: FIRST_SYNC_DAYS }).catch((e) => console.warn('[health] first sync failed:', e.message));
  return { userId: claims.userId };
}

async function disconnectOura(userId) {
  const ref = db().collection(CONNECTIONS).doc(userId);
  const snap = await ref.get();
  const conn = snap.exists ? snap.data().oura : null;
  if (conn && conn.accessToken) {
    try { await oura.revoke(box.open(conn.accessToken)); } catch { /* sealed with an old key: just drop it */ }
  }
  // The tokens go for real, not just a flag
  const { FieldValue } = require('firebase-admin').firestore;
  await ref.set({ oura: { connected: false, disconnectedAt: new Date().toISOString(), accessToken: FieldValue.delete(), refreshToken: FieldValue.delete() } }, { merge: true });
  return { connected: false };
}

/**
 * A usable access token. Oura's refresh tokens are single-use, so the new pair
 * is written (in a transaction that re-reads it) before it's returned: two
 * syncs racing can't both spend the same refresh token.
 */
async function accessTokenFor(userId) {
  const ref = db().collection(CONNECTIONS).doc(userId);
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const conn = snap.exists ? snap.data().oura : null;
    if (!conn || !conn.connected) return null;
    if (Date.parse(conn.expiresAt) - Date.now() > 10 * 60 * 1000) return box.open(conn.accessToken);
    try {
      const fresh = await oura.refresh(box.open(conn.refreshToken));
      tx.set(ref, { oura: { ...conn, accessToken: box.seal(fresh.accessToken), refreshToken: box.seal(fresh.refreshToken || box.open(conn.refreshToken)), expiresAt: fresh.expiresAt, lastError: null } }, { merge: true });
      return fresh.accessToken;
    } catch (e) {
      if (e.reconnect) {
        tx.set(ref, { oura: { ...conn, connected: false, lastError: 'reconnect', disconnectedAt: new Date().toISOString() } }, { merge: true });
        return null;
      }
      throw e;
    }
  });
}

// MARK: - Days

async function writeDays(userId, source, byDay) {
  const entries = Object.entries(byDay);
  for (let i = 0; i < entries.length; i += 400) {
    const refs = entries.slice(i, i + 400).map(([day]) => db().collection(DAYS).doc(`${userId}_${day}`));
    const snaps = await db().getAll(...refs);
    const batch = db().batch();
    snaps.forEach((snap, j) => {
      const [day, fields] = entries[i + j];
      const old = snap.exists ? snap.data() : {};
      const ouraFields = source === 'oura' ? fields : (old.oura || {});
      const healthFields = source === 'health' ? fields : (old.health || {});
      const merged = merge(ouraFields, healthFields);
      const clear = Object.fromEntries(FIELDS.filter((f) => !(f in merged)).map((f) => [f, null]));
      batch.set(refs[j], { userId, day, oura: ouraFields, health: healthFields, ...clear, ...merged, updatedAt: new Date().toISOString() });
    });
    await batch.commit();
  }
}

async function syncOura(userId, { days = 3, now = new Date() } = {}) {
  const token = await accessTokenFor(userId);
  if (!token) return { synced: false, reason: 'not_connected' };
  const endDate = now.toISOString().slice(0, 10);
  const startDate = dayKeyMinus(endDate, days);
  const get = (name) => oura.collection(token, name, { startDate, endDate: dayKeyMinus(endDate, -1) });
  try {
    const [dailySleep, dailyReadiness, dailyActivity, sleep, dailySpo2] = await Promise.all(
      ['daily_sleep', 'daily_readiness', 'daily_activity', 'sleep', 'daily_spo2'].map(get));
    const byDay = fromOura({ dailySleep, dailyReadiness, dailyActivity, sleep, dailySpo2 });
    await writeDays(userId, 'oura', byDay);
    await db().collection(CONNECTIONS).doc(userId).set({ oura: { lastSyncAt: now.toISOString(), lastError: null } }, { merge: true });
    await evaluatePlansFor(userId, { now });
    await evaluateSelf(userId, { now });
    return { synced: true, days: Object.keys(byDay).length };
  } catch (e) {
    await db().collection(CONNECTIONS).doc(userId).set({ oura: { lastError: String(e.message).slice(0, 200), lastErrorAt: now.toISOString() } }, { merge: true });
    throw e;
  }
}

/** The parent's phone sends Apple Health days (sleep, heart, steps). */
async function uploadAppleHealth(userId, rawDays, { now = new Date() } = {}) {
  const list = Array.isArray(rawDays) ? rawDays.slice(0, 60) : [];
  const byDay = {};
  for (const raw of list) {
    const parsed = fromAppleHealth(raw);
    if (parsed && Object.keys(parsed.fields).length) byDay[parsed.day] = parsed.fields;
  }
  if (Object.keys(byDay).length) await writeDays(userId, 'health', byDay);
  await db().collection(CONNECTIONS).doc(userId).set({ userId, appleHealth: { connected: true, lastUploadAt: now.toISOString() } }, { merge: true });
  await evaluatePlansFor(userId, { now });
  await evaluateSelf(userId, { now, timezone: null });
  return { days: Object.keys(byDay).length };
}

async function daysFor(userId, { endDay, count = DASHBOARD_DAYS + 14 }) {
  const startDay = dayKeyMinus(endDay, count);
  const snap = await db().collection(DAYS)
    .where('userId', '==', userId).where('day', '>=', startDay).where('day', '<=', endDay).get();
  return snap.docs.map((d) => d.data()).sort((a, b) => (a.day < b.day ? -1 : 1));
}

// MARK: - Heads-ups

async function sharedPlansOf(parentId) {
  const snap = await db().collection(COLLECTIONS.CARE_PLANS).where('parentId', '==', parentId).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((p) => p.status === 'active' && p.healthSharing && p.healthSharing.enabled);
}

async function evaluatePlansFor(parentId, { now = new Date() } = {}) {
  const plans = await sharedPlansOf(parentId);
  if (!plans.length) return [];
  const connSnap = await db().collection(CONNECTIONS).doc(parentId).get();
  const conn = connSnap.exists ? connSnap.data() : {};
  const hasRing = !!(conn.oura && conn.oura.connected && conn.oura.lastSyncAt);
  const sent = [];
  for (const plan of plans) {
    const dayKey = localDateKey(plan.timezone, now);
    const days = await daysFor(parentId, { endDay: dayKey, count: 20 });
    const signals = signalsFor(days, dayKey, { localHour: Math.floor(localClock(plan.timezone, now).minutes / 60), hasRing });
    if (!signals.length) continue;
    const histSnap = await db().collection(ALERTS).where('planId', '==', plan.id).where('dayKey', '>=', dayKeyMinus(dayKey, 4)).get();
    const fresh = headsUp(signals, histSnap.docs.map((d) => d.data()), dayKey);
    if (!fresh) continue;
    const ref = db().collection(ALERTS).doc(`${plan.id}_${dayKey}`);
    try {
      // The doc id is the lock: one heads-up per plan per day, whatever races
      await ref.create({ planId: plan.id, parentId, dayKey, kinds: fresh.map((s) => s.kind), texts: fresh.map((s) => s.text), sentAt: now.toISOString() });
    } catch { continue; }
    const name = plan.parentName || 'Your family member';
    const notifyQuiet = require('../notifyQuiet');
    const team = [plan.ownerId, ...(plan.watchers || []).filter((w) => w.status === 'active').map((w) => w.userId)];
    for (const userId of team) {
      notifyQuiet.sendInBackground(userId, {
        type: ALERT_PUSH_TYPE,
        title: `Heads up · ${name}`,
        body: fresh.map((s) => s.text).join(' · '),
        data: { widgetId: 'howareyou', planId: plan.id, dayKey }
      }, 'health-alert');
    }
    sent.push({ planId: plan.id, kinds: fresh.map((s) => s.kind) });
  }
  return sent;
}

/**
 * Health & Body (Wes, 2026-12-11: "Opt in for pushes"): the same rules, about
 * yourself, to yourself — only when you switched notes on, at most one a day,
 * each kind at most every 3 days. Never to anyone else.
 */
async function evaluateSelf(userId, { now = new Date(), timezone = undefined } = {}) {
  const connSnap = await db().collection(CONNECTIONS).doc(userId).get();
  const conn = connSnap.exists ? connSnap.data() : {};
  if (!(conn.prefs && conn.prefs.notify)) return null;
  const zone = timezone !== undefined && timezone !== null ? timezone : (conn.prefs.timezone || null);
  const dayKey = localDateKey(zone, now);
  const days = await daysFor(userId, { endDay: dayKey, count: 20 });
  const hasRing = !!(conn.oura && conn.oura.connected && conn.oura.lastSyncAt);
  const signals = signalsFor(days, dayKey, { localHour: Math.floor(localClock(zone, now).minutes / 60), hasRing })
    // "Not worn" is for family watching someone; you know whether you wore it
    .filter((sig) => sig.kind !== 'no_data');
  if (!signals.length) return null;
  const histSnap = await db().collection(ALERTS).where('planId', '==', `self_${userId}`).where('dayKey', '>=', dayKeyMinus(dayKey, 4)).get();
  const fresh = headsUp(signals, histSnap.docs.map((d) => d.data()), dayKey);
  if (!fresh) return null;
  try {
    await db().collection(ALERTS).doc(`self_${userId}_${dayKey}`).create({ planId: `self_${userId}`, parentId: userId, dayKey, kinds: fresh.map((x) => x.kind), texts: fresh.map((x) => x.text), sentAt: now.toISOString() });
  } catch { return null; }
  require('../notifyQuiet').sendInBackground(userId, {
    type: SELF_PUSH_TYPE,
    title: 'Health & Body',
    body: fresh.map((x) => x.text.replace(/ \(usually/, ' (your usual')).join(' · '),
    data: { widgetId: 'health', dayKey }
  }, 'health-note');
  return fresh;
}

/** Health & Body settings: notes on/off (the person's own pushes). */
async function setPrefs(userId, { notify, timezone } = {}) {
  const prefs = {};
  if (typeof notify === 'boolean') prefs.notify = notify;
  if (typeof timezone === 'string' && timezone.length < 64) prefs.timezone = timezone;
  await db().collection(CONNECTIONS).doc(userId).set({ userId, prefs }, { merge: true });
  return { prefs };
}

/** Last night's sleep was rough: the plan's next check-in should ask about it. */
async function roughNight(parentId, dayKey) {
  const snap = await db().collection(DAYS).doc(`${parentId}_${dayKey}`).get();
  if (!snap.exists) return false;
  const days = await daysFor(parentId, { endDay: dayKey, count: 15 });
  return signalsFor(days, dayKey, { localHour: 0 }).some((s) => s.kind === 'low_sleep' || s.kind === 'low_readiness');
}

// MARK: - Reading

function presentDay(d) {
  const out = { day: d.day };
  for (const f of FIELDS) if (d[f] != null) out[f] = d[f];
  out.sources = [d.oura && Object.keys(d.oura).length ? 'oura' : null, d.health && Object.keys(d.health).length ? 'appleHealth' : null].filter(Boolean);
  return out;
}

function presentConnections(conn = {}) {
  return {
    oura: { connected: !!(conn.oura && conn.oura.connected), lastSyncAt: (conn.oura && conn.oura.lastSyncAt) || null, needsReconnect: !!(conn.oura && conn.oura.lastError === 'reconnect'), available: oura.isConfigured() },
    appleHealth: { connected: !!(conn.appleHealth && conn.appleHealth.connected), lastUploadAt: (conn.appleHealth && conn.appleHealth.lastUploadAt) || null }
  };
}

/** The dashboard: 30 days, each metric's usual, the recent heads-ups. */
async function dashboard(parentId, { timezone = null, planId = null, now = new Date() } = {}) {
  const endDay = localDateKey(timezone, now);
  const [days, connSnap, alertsSnap] = await Promise.all([
    daysFor(parentId, { endDay }),
    db().collection(CONNECTIONS).doc(parentId).get(),
    planId ? db().collection(ALERTS).where('planId', '==', planId).where('dayKey', '>=', dayKeyMinus(endDay, DASHBOARD_DAYS)).get() : null
  ]);
  const usual = {};
  for (const f of ['sleepScore', 'readinessScore', 'activityScore', 'sleepMinutes', 'lowestHeartRate', 'restingHeartRate', 'averageHrv', 'steps', 'spo2']) {
    const v = baseline(days, endDay, f);
    if (v != null) usual[f] = Math.round(v * 10) / 10;
  }
  const shown = days.filter((d) => d.day > dayKeyMinus(endDay, DASHBOARD_DAYS)).map(presentDay);
  return {
    today: endDay,
    days: shown,
    usual,
    connections: presentConnections(connSnap.exists ? connSnap.data() : {}),
    headsUps: alertsSnap ? alertsSnap.docs.map((d) => d.data()).sort((a, b) => (a.dayKey < b.dayKey ? 1 : -1)).slice(0, 10)
      .map((a) => ({ dayKey: a.dayKey, texts: a.texts || [] })) : []
  };
}

async function myStatus(userId) {
  const [connSnap, plansSnap] = await Promise.all([
    db().collection(CONNECTIONS).doc(userId).get(),
    db().collection(COLLECTIONS.CARE_PLANS).where('parentId', '==', userId).get()
  ]);
  const plans = plansSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => ['active', 'paused'].includes(p.status));
  const conn = connSnap.exists ? connSnap.data() : {};
  return {
    connections: presentConnections(conn),
    prefs: { notify: !!(conn.prefs && conn.prefs.notify) },
    plans: plans.map((p) => ({ planId: p.id, ownerName: p.ownerName || null, sharing: !!(p.healthSharing && p.healthSharing.enabled) }))
  };
}

/** Only the parent turns sharing on or off, plan by plan. */
async function setSharing(userId, planId, enabled) {
  const ref = db().collection(COLLECTIONS.CARE_PLANS).doc(String(planId || ''));
  const snap = await ref.get();
  if (!snap.exists || snap.data().parentId !== userId) throw new ServiceError(403, 'not_yours', 'Only the person being checked on can share their health.');
  await ref.set({ healthSharing: { enabled: !!enabled, changedAt: new Date().toISOString() } }, { merge: true });
  return { planId, sharing: !!enabled };
}

/** The team's view of one plan (the parent sees theirs whether shared or not). */
async function planDashboard(userId, planId) {
  const snap = await db().collection(COLLECTIONS.CARE_PLANS).doc(String(planId || '')).get();
  if (!snap.exists) throw new ServiceError(404, 'not_found', 'That check-in isn’t available.');
  const plan = { id: snap.id, ...snap.data() };
  const team = [plan.ownerId, ...(plan.watchers || []).filter((w) => w.status === 'active').map((w) => w.userId)];
  const isParent = plan.parentId === userId;
  if (!isParent && !team.includes(userId)) throw new ServiceError(404, 'not_found', 'That check-in isn’t available.');
  const sharing = !!(plan.healthSharing && plan.healthSharing.enabled);
  const base = { planId: plan.id, parentName: plan.parentName || null, sharing, isParent };
  if (!sharing && !isParent) return { ...base, days: [], usual: {}, headsUps: [], connections: null };
  return { ...base, ...(await dashboard(plan.parentId, { timezone: plan.timezone, planId: plan.id })) };
}

// MARK: - Scheduled

// The job has 5 minutes (Cloud Scheduler); stop with room to answer
const SYNC_BUDGET_MS = 4 * 60 * 1000;
const SYNC_AT_ONCE = 5;

/**
 * Hourly: every connected ring whose data is older than ~an hour. A few rings
 * at once, the one waiting longest first, and stop at `deadlineMs`: one after
 * another with no limit, a few hundred rings would run past the job's
 * 5 minutes and the same people at the end of the list would never be
 * reached (capacity audit, 2026-12-16). Whoever is left is first next hour.
 */
async function syncAll({ now = new Date(), deadlineMs = SYNC_BUDGET_MS, clock = Date.now, sync = syncOura } = {}) {
  const snap = await db().collection(CONNECTIONS).where('oura.connected', '==', true).get();
  const results = { users: snap.size, synced: 0, failed: 0, skipped: 0, notReached: 0 };
  const lastOf = (doc) => Date.parse((doc.data().oura || {}).lastSyncAt || 0) || 0;
  const due = snap.docs.filter((doc) => now.getTime() - lastOf(doc) >= SYNC_EVERY_MS).sort((a, b) => lastOf(a) - lastOf(b));
  results.skipped = snap.size - due.length;
  const stopAt = clock() + deadlineMs;
  for (let i = 0; i < due.length; i += SYNC_AT_ONCE) {
    if (clock() >= stopAt) { results.notReached = due.length - i; break; }
    // eslint-disable-next-line no-await-in-loop
    await Promise.all(due.slice(i, i + SYNC_AT_ONCE).map(async (doc) => {
      const last = lastOf(doc);
      try {
        const r = await sync(doc.id, { days: last ? 3 : FIRST_SYNC_DAYS, now });
        if (r.synced) results.synced += 1; else results.skipped += 1;
      } catch (e) {
        results.failed += 1;
        console.warn(`[health] sync failed for ${doc.id}: ${e.message}`);
      }
    }));
  }
  // Apple Health-only people: the missing-night rule doesn't apply, but a day
  // uploaded late at night still gets judged in the morning
  return results;
}

module.exports = {
  evaluateSelf, setPrefs, SELF_PUSH_TYPE,
  startOuraConnect, finishOuraConnect, disconnectOura, syncOura, uploadAppleHealth, syncAll,
  evaluatePlansFor, roughNight, dashboard, planDashboard, myStatus, setSharing, presentDay,
  CONNECTIONS, DAYS, ALERTS, ALERT_PUSH_TYPE
};
