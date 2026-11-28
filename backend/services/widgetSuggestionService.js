// backend/services/widgetSuggestionService.js
//
// "Suggest a widget" on the Widgets tab's Manage sheet (Wes, 2026-11-28):
// an idea for a small everyday task that should be one tap from the Home
// Screen. Stored in `widgetSuggestions` and sent to the admin (email + push)
// as it arrives — every one, never folded into "+3 more like this".
const { getFirestore } = require('../config/firebase');
const { ServiceError } = require('../utils/serviceError');
const { nowIso } = require('../utils/ids');

const COLLECTION = 'widgetSuggestions';
const MIN_TEXT = 8;
const MAX_TEXT = 500;
const MAX_WIDGET_IDS = 60;
const SOURCES = ['manage', 'tab'];
const WIDGET_ID_RE = /^[a-z0-9_-]{1,40}$/i;

/** Pure: the request body as a stored suggestion, or a ServiceError. */
function parseSuggestion(body = {}) {
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) throw new ServiceError(400, 'empty', 'Tell us the idea first.');
  if (text.length < MIN_TEXT) throw new ServiceError(400, 'too_short', 'A few more words, so we picture it.');
  if (text.length > MAX_TEXT) throw new ServiceError(400, 'too_long', `Keep it under ${MAX_TEXT} characters.`);
  const source = SOURCES.includes(body.source) ? body.source : 'other';
  const enabledWidgetIds = Array.isArray(body.enabledWidgetIds)
    ? body.enabledWidgetIds.filter((id) => typeof id === 'string' && WIDGET_ID_RE.test(id)).slice(0, MAX_WIDGET_IDS)
    : [];
  const appVersion = typeof body.appVersion === 'string' && body.appVersion.trim() ? body.appVersion.trim().slice(0, 20) : null;
  return { text, source, enabledWidgetIds, appVersion };
}

/** The admin's email/push: the idea first, then who and from where. */
function alertBody(doc) {
  const who = `${doc.displayName || '(no name)'} <${doc.email || 'no email'}> (${doc.userId})`;
  const lines = [doc.text, '', `From: ${who}`, `Source: ${doc.source}${doc.appVersion ? ` · app ${doc.appVersion}` : ''}`];
  if (doc.enabledWidgetIds.length) lines.push(`Widgets on: ${doc.enabledWidgetIds.join(', ')}`);
  return lines.join('\n');
}

/**
 * Store the idea and tell the admin. `user` is req.user (uid, email,
 * displayName). Returns { id }.
 */
async function submitSuggestion(user, body, deps = {}) {
  const db = deps.db || getFirestore();
  const { alertAdmin } = deps.adminAlerts || require('./adminAlerts');
  const parsed = parseSuggestion(body);
  const userId = user.uid || user.id;
  const doc = {
    userId,
    displayName: user.displayName || null,
    email: user.email || null,
    ...parsed,
    status: 'new',
    createdAt: nowIso()
  };
  const ref = await db.collection(COLLECTION).add(doc);
  await alertAdmin({
    key: `widget_suggestion_${ref.id}`,
    minIntervalMs: 0,
    title: `Widget idea from ${doc.displayName || doc.email || userId}`,
    body: alertBody(doc)
  });
  return { id: ref.id };
}

module.exports = { parseSuggestion, submitSuggestion, alertBody, COLLECTION, MIN_TEXT, MAX_TEXT };
