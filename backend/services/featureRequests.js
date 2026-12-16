// backend/services/featureRequests.js — "FavCircles can't do that yet"
// (Wes, 2026-12-16: "if someone asks their ai to have FavCircles do something
// we don't yet have as a feature, we will be notified and will build the
// capability and follow up with that user. Let them know").
//
// The person's assistant sends what they asked for, in their words. It is
// stored in `featureRequests` and sent to the admin as it arrives (every one,
// never folded together). The dashboard lists them; marking one built or
// declined can email the person the follow-up.
const { getFirestore } = require('../config/firebase');
const { ServiceError } = require('../utils/serviceError');
const { nowIso } = require('../utils/ids');
const { clean, escapeHtml } = require('../utils/text');

const COLLECTION = 'featureRequests';
const MIN_TEXT = 10;
const MAX_TEXT = 1000;
const STATUSES = ['new', 'planned', 'built', 'declined'];

/** Pure: the request body as a stored request, or a ServiceError. */
function parseRequest(body = {}) {
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) throw new ServiceError(400, 'empty', 'Say what you wanted FavCircles to do.');
  if (text.length < MIN_TEXT) throw new ServiceError(400, 'too_short', 'A few more words, so we understand what you need.');
  if (text.length > MAX_TEXT) throw new ServiceError(400, 'too_long', `Keep it under ${MAX_TEXT} characters.`);
  return {
    text,
    // What they were trying to get done, if the assistant knows (a sentence)
    goal: clean(body.goal, 300) || null,
    // Which assistant sent it ("Claude", "ChatGPT"…): free text, for the follow-up
    assistant: clean(body.assistant, 40) || null,
    venueId: clean(body.venueId, 60) || null
  };
}

function alertBody(doc) {
  return [
    doc.text,
    doc.goal ? `\nWhat they were doing: ${doc.goal}` : null,
    '',
    `From: ${doc.displayName || '(no name)'} <${doc.email || 'no email'}> (${doc.userId})`,
    doc.assistant ? `Asked through: ${doc.assistant}` : null,
    doc.venueId ? `Store: ${doc.venueId}` : null,
    '\nThey were told FavCircles has been notified and will follow up. Admin dashboard → Approvals → Feature requests.'
  ].filter((x) => x !== null).join('\n');
}

/** Store the request and tell the admin. `user` is req.user. Returns { id }. */
async function submit(user, body, deps = {}) {
  const db = deps.db || getFirestore();
  const { alertAdmin } = deps.adminAlerts || require('./adminAlerts');
  const parsed = parseRequest(body);
  const doc = {
    userId: user.uid || user.id, displayName: user.displayName || null, email: user.email || null,
    ...parsed, status: 'new', note: null, followedUpAt: null, createdAt: deps.now || nowIso()
  };
  const ref = await db.collection(COLLECTION).add(doc);
  await alertAdmin({ key: `feature_request_${ref.id}`, minIntervalMs: 0, title: `Feature request from ${doc.displayName || doc.email || doc.userId}`, body: alertBody(doc) });
  return { id: ref.id };
}

/** Newest first; `status` narrows. */
async function list({ status = null, limit = 200, db = getFirestore() } = {}) {
  const snap = await db.collection(COLLECTION).orderBy('createdAt', 'desc').limit(limit).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r) => !status || r.status === status);
}

/**
 * Mark a request planned / built / declined. With `tellThem`, the person is
 * emailed the note (the follow-up they were promised).
 */
async function setStatus(id, { status, note = null, tellThem = false, adminUid = null }, deps = {}) {
  const db = deps.db || getFirestore();
  if (!STATUSES.includes(status)) throw new ServiceError(400, 'bad_status', `Status is one of: ${STATUSES.join(', ')}.`);
  const ref = db.collection(COLLECTION).doc(String(id));
  const doc = await ref.get();
  if (!doc.exists) throw new ServiceError(404, 'not_found', 'That request wasn’t found.');
  const row = doc.data();
  const words = clean(note, 1000) || null;
  const now = deps.now || nowIso();
  const patch = { status, note: words, decidedBy: adminUid, updatedAt: now };
  if (tellThem) {
    if (!row.email) throw new ServiceError(409, 'no_email', 'This person has no email on file to follow up with.');
    if (!words) throw new ServiceError(400, 'no_note', 'Write the note to send them.');
    const send = deps.sendEmail || ((m) => require('./emailService').sendEmail(m));
    const text = [`Hi${row.displayName ? ` ${row.displayName.split(' ')[0]}` : ''},`, '', 'You asked FavCircles for this through your AI assistant:', `“${row.text}”`, '', words, '', 'Wesley, FavCircles'].join('\n');
    await send({ to: row.email, subject: 'About what you asked FavCircles for', text, html: `<div style="font:15px/1.6 -apple-system,Helvetica,Arial,sans-serif;white-space:pre-wrap">${escapeHtml(text)}</div>` });
    patch.followedUpAt = now;
  }
  await ref.update(patch);
  return { id: String(id), ...row, ...patch };
}

module.exports = { COLLECTION, STATUSES, MIN_TEXT, MAX_TEXT, parseRequest, alertBody, submit, list, setStatus };
