// backend/services/firstPlaceNudge.js
//
// "Your first place" email (Wes, 2026-12-11: "We need a way to keep new users
// that directly download the app engaged"). Lance Snipes downloaded the app,
// signed in with Google and left without saving a place; with no push token
// the day 1/2/5 starter pushes could never reach him. So the day after
// signing up, anyone with an empty map gets one email: the places people
// near them love, each a tap away from its page in the app (Add saves it).
//
// Once per person, never again. Skipped for test accounts, Apple relay
// addresses, anyone who opted out of getting-started emails, and anyone who
// got another of our emails in the last two days.
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { isHiddenAccount } = require('./hiddenAccounts');
const { recentlyEmailed, toMs } = require('./emailCadence');
const { escapeHtml: esc } = require('../utils/text');

const PREFERENCE_KEY = 'startEmails';
const MIN_HOURS = 12;
const MAX_DAYS = 7;
const PLACES_SHOWN = 6;
const BRAND_BLUE = '#3478F6';
const BASE = 'https://api.favcircles.com';
const POSTAL_ADDRESS = 'FavCircles · PO Box 1540, Charlotte, NC 28203';
const unsubscribeUrl = (userId) => require('./followSuggestionEmailService').unsubscribeUrl(userId, PREFERENCE_KEY);

/** Why this person gets no email, or null to send. `placeCount` = their saves. Pure. */
function skipReason(user, placeCount, now = Date.now()) {
  if (user.firstPlaceNudge && user.firstPlaceNudge.sentAt) return 'already_sent';
  if (placeCount > 0) return 'has_places';
  const created = toMs(user.createdAt);
  if (created === null) return 'no_signup_date';
  if (now - created < MIN_HOURS * 3600000) return 'too_new';
  if (now - created > MAX_DAYS * 86400000) return 'too_old';
  if (user.emailPreferences && user.emailPreferences[PREFERENCE_KEY] === false) return 'opted_out';
  const email = String(user.email || '').trim();
  if (!email || email.endsWith('@privaterelay.appleid.com')) return 'no_usable_email';
  if (user.isDeleted || user.deletedAt) return 'deleted';
  if (isHiddenAccount(user)) return 'internal';
  if (recentlyEmailed(user, now)) return 'other_email_recently';
  return null;
}

const firstNameOf = (user) => ((user.firstName || user.displayName || '').trim().split(/\s+/)[0]) || null;
const placeUrl = (p) => `${BASE}/place/${encodeURIComponent(p.globalPlaceId)}`;
const savedBy = (n) => (n > 1 ? `Saved by ${n} people near you` : 'Saved by someone near you');

/** { subject, html, text } for one person. `places` = nearbyForViewer rows. Pure. */
function buildEmail({ user, places, unsub }) {
  const name = firstNameOf(user);
  const subject = name ? `${name}, what's the one place you love most?` : "What's the one place you love most?";
  const shown = places.slice(0, PLACES_SHOWN);
  const cards = shown.map((p) => `
    <tr><td style="padding:0 0 12px;">
      <a href="${esc(placeUrl(p))}" style="display:block;text-decoration:none;color:#111;border:1px solid #e6e8ee;border-radius:12px;overflow:hidden;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
          ${p.photo ? `<td width="96" style="width:96px;"><img src="${esc(p.photo)}" alt="" width="96" height="96" style="display:block;width:96px;height:96px;object-fit:cover;"></td>` : ''}
          <td style="padding:12px 14px;vertical-align:middle;">
            <div style="font-size:16px;font-weight:700;color:#111;">${esc(p.name)}</div>
            <div style="font-size:13px;color:#666;margin-top:3px;">${esc(savedBy(p.saverCount || 1))}</div>
            <div style="font-size:13px;color:${BRAND_BLUE};font-weight:600;margin-top:6px;">Save it to your map ›</div>
          </td>
        </tr></table>
      </a>
    </td></tr>`).join('');
  const html = `
<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;">
  <div style="background:${BRAND_BLUE};padding:26px 24px;border-radius:0 0 14px 14px;">
    <h1 style="color:#ffffff;margin:0;font-size:22px;line-height:1.3;">${esc(subject)} 📍</h1>
    <p style="color:rgba(255,255,255,0.92);margin:8px 0 0;font-size:15px;line-height:1.45;">
      Your FavCircles map is empty. Save the one place you'd send a friend to, and it's the first pin on your map.
    </p>
  </div>
  <div style="padding:20px 24px 4px;">
    <p style="margin:0 0 14px;font-size:15px;color:#333;line-height:1.45;">${shown.length ? 'People near you love these. Tap one you love too, then tap <b>Add</b>.' : ''}</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${cards}</table>
  </div>
  <div style="padding:8px 24px 22px;text-align:center;">
    <a href="${BASE}/app/open?path=add-place" style="display:inline-block;background:${BRAND_BLUE};color:#ffffff;text-decoration:none;font-weight:600;font-size:16px;padding:13px 28px;border-radius:9px;">
      Add the place you love most
    </a>
    <p style="margin:12px 0 0;font-size:13px;color:#666;">Not on the list? Search for it in the app: it takes a few seconds.</p>
  </div>
  <div style="padding:0 24px 26px;color:#999;font-size:12px;text-align:center;">
    <p style="margin:0;">You're getting this because you joined FavCircles this week. We'll only send it once.</p>
    <p style="margin:6px 0 0;"><a href="${esc(unsub)}" style="color:#999;">Don't send me getting-started emails</a></p>
    <p style="margin:6px 0 0;">${POSTAL_ADDRESS}</p>
  </div>
</div>`;
  const text = [
    subject, '',
    'Your FavCircles map is empty. Save the one place you\'d send a friend to, and it\'s the first pin on your map.', '',
    ...(shown.length ? ['People near you love these. Tap one you love too, then tap Add:', ...shown.map((p) => `- ${p.name}: ${placeUrl(p)}`), ''] : []),
    `Add the place you love most: ${BASE}/app/open?path=add-place`, '',
    `Don't send me getting-started emails: ${unsub}`, POSTAL_ADDRESS
  ].join('\n');
  return { subject, html, text };
}

// The job has 10 minutes (Cloud Scheduler and the server both); stop with room to answer
const RUN_BUDGET_MS = 8.5 * 60 * 1000;
const PAGE_SIZE = 300;
const AT_ONCE = 6;

/** Saves this person has (1 read is enough: any save means no email). */
async function hasPlaces(db, userId) {
  const snap = await db.collection(COLLECTIONS.PLACES).where('addedBy', '==', userId).limit(5).get();
  return snap.docs.some((d) => !d.data().deletedAt);
}

/**
 * The daily run: everyone who signed up 12 hours to 7 days ago with an empty
 * map and no nudge yet. `toOverride` sends one person's email to another
 * address (a preview) and stamps nothing.
 *
 * Read a page of sign-ups at a time, oldest first, a few people at once, and
 * stop at `deadlineMs`: the run used to load the whole week's sign-ups and
 * work through them one by one, which a big week would never finish inside
 * the job's 10 minutes (capacity audit, 2026-12-16). Whoever a run doesn't
 * reach is still unstamped, so the next day's run sends theirs; oldest first
 * means the people about to pass 7 days are reached first.
 */
async function run({ db = getFirestore(), now = Date.now(), dryRun = false, onlyUserId = null, toOverride = null,
  deadlineMs = RUN_BUDGET_MS, clock = Date.now, pageSize = PAGE_SIZE } = {}) {
  const emailService = require('./emailService');
  const lovedPlaces = require('./networkLovedPlaces');
  const since = new Date(now - MAX_DAYS * 86400000).toISOString();
  const stopAt = clock() + deadlineMs;
  const results = [];

  const handle = async (doc) => {
    const user = { id: doc.id, ...doc.data() };
    // The cheap reasons first: most of the week's sign-ups are too new,
    // already sent or opted out, and need no read of their places
    const early = toOverride ? null : skipReason(user, 0, now);
    if (early) return { userId: user.id, sent: false, reason: early };
    const placeCount = (await hasPlaces(db, user.id)) ? 1 : 0;
    if (placeCount) return { userId: user.id, sent: false, reason: 'has_places' };
    const places = await lovedPlaces.nearbyForViewer(user.id, { limit: PLACES_SHOWN }).catch(() => []);
    const unsub = unsubscribeUrl(user.id);
    const mail = buildEmail({ user, places, unsub });
    if (dryRun) return { userId: user.id, sent: false, reason: 'dry_run', subject: mail.subject, places: places.map((p) => p.name) };
    await emailService.sendEmail({
      to: toOverride || user.email.trim(), subject: mail.subject, html: mail.html, text: mail.text, kind: 'first_place',
      headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
    });
    if (!toOverride) {
      await db.collection(COLLECTIONS.USERS).doc(user.id).set({ firstPlaceNudge: { sentAt: new Date(now).toISOString(), places: places.length } }, { merge: true });
    }
    return { userId: user.id, sent: true, places: places.length };
  };

  let stoppedEarly = false;
  if (onlyUserId) {
    const doc = await db.collection(COLLECTIONS.USERS).doc(onlyUserId).get();
    if (doc.exists) results.push(await handle(doc));
  } else {
    let last = null;
    for (;;) {
      let query = db.collection(COLLECTIONS.USERS).where('createdAt', '>=', since).orderBy('createdAt').limit(pageSize);
      if (last) query = query.startAfter(last);
      // eslint-disable-next-line no-await-in-loop
      const page = (await query.get()).docs;
      for (let i = 0; i < page.length; i += AT_ONCE) {
        if (clock() >= stopAt) { stoppedEarly = true; break; }
        // eslint-disable-next-line no-await-in-loop
        results.push(...await Promise.all(page.slice(i, i + AT_ONCE).map(handle)));
      }
      if (stoppedEarly || page.length < pageSize) break;
      last = page[page.length - 1];
    }
  }
  return { checked: results.length, sent: results.filter((r) => r.sent).length, stoppedEarly, results };
}

module.exports = { run, skipReason, buildEmail, PREFERENCE_KEY, MIN_HOURS, MAX_DAYS };
