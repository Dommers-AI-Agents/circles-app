// backend/services/onlineStore/domainRequests.js — "I'd like this domain for
// my store" (Wes, 2026-12-16): the owner asks for a name that is free, a
// person at FavCircles registers it (in our account; it is handed over on
// request if the store leaves) and points it at the store's website
// (services/storeSiteDomains, scripts/store-domain.js).
//
// One standard domain comes with Business, and only once the store has really
// paid (storeState.canRequestDomain): a domain costs us money each year, so
// it is never given during a free period. An owner who already owns a domain
// emails us instead and we call to make the DNS change with them.
//
// The availability check is a hint, not a promise: nothing is theirs until a
// person registers it.
const { getFirestore } = require('../../config/firebase');
const { ServiceError } = require('../../utils/serviceError');
const { nowIso } = require('../../utils/ids');
const { clean } = require('../../utils/text');
const state = require('./storeState');

const COLLECTION = 'storeDomainRequests';
// Names that cost about what we planned for; anything else is a conversation
const TLDS = ['com', 'net', 'org', 'co', 'us', 'shop', 'store', 'biz', 'info'];
const STATUSES = ['requested', 'registered', 'live', 'declined'];
const OPEN = ['requested', 'registered'];
const CONTACT = 'wesley@favcircles.com';
const RDAP = {
  com: 'https://rdap.verisign.com/com/v1/domain/',
  net: 'https://rdap.verisign.com/net/v1/domain/',
  org: 'https://rdap.publicinterestregistry.org/rdap/domain/'
};

/**
 * "https://WWW.SalsBakery.com/" → { domain: 'salsbakery.com', tld: 'com' }.
 * A registrable name only: one label and an ending we offer. Pure.
 */
function normalizeRequested(input) {
  const host = require('../storeSiteDomains').normalizeDomain(input).replace(/^www\./, '');
  const labels = host.split('.');
  if (labels.length !== 2) throw new ServiceError(400, 'bad_domain', 'Give the name you’d like, such as salsbakery.com (no “www” and nothing in front of it).');
  const tld = labels[1];
  if (!TLDS.includes(tld)) {
    throw new ServiceError(400, 'tld_not_offered', `We register names ending in ${TLDS.map((t) => `.${t}`).join(', ')}. For another ending, email ${CONTACT}.`);
  }
  if (labels[0].length < 3) throw new ServiceError(400, 'bad_domain', 'That name is too short to register.');
  return { domain: host, tld };
}

/**
 * Whether a name looks free: true, false, or null when we couldn't tell.
 * Asks the public registry directory (RDAP): "no such domain" means free.
 */
async function looksAvailable(domain, { fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  // Each registry's own directory. Only endings whose directory we checked
  // answers 200 for a taken name and 404 for a free one (2026-12-16): the
  // shared rdap.org answers 404 for .co and .us whatever the name, which
  // would read as "available". Any other ending: we can't tell.
  const base = RDAP[domain.split('.').pop()];
  if (!base) return null;
  try {
    const res = await fetchImpl(`${base}${encodeURIComponent(domain)}`, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'application/rdap+json' } });
    if (res.status === 404) return true;
    if (res.status === 200) return false;
    return null;
  } catch (error) { return null; }
}

const takenMessage = (domain) => `${domain} looks taken. If it’s already yours, email ${CONTACT} and we’ll call you to point it at your store. Otherwise try another name.`;

/** A look before asking: { domain, available } (a hint). */
async function check(input, deps = {}) {
  const { domain } = normalizeRequested(input);
  const available = await (deps.looksAvailable || looksAvailable)(domain);
  return {
    domain, available,
    message: available === true ? `${domain} looks available. Nothing is reserved until FavCircles registers it.`
      : available === false ? takenMessage(domain)
        : `We couldn’t check ${domain} just now. You can still ask for it and we’ll confirm.`
  };
}

const openFor = async (db, venueId) => {
  const snap = await db.collection(COLLECTION).where('venueId', '==', String(venueId)).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
};

/** The store's requests, newest first. */
async function forVenue(venueId, { db = getFirestore() } = {}) {
  return (await openFor(db, venueId)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/**
 * Ask for a domain. Refused when the store hasn't paid yet, already has its
 * domain or a request waiting, or the name looks taken.
 */
async function request(venue, user, input, deps = {}) {
  const db = deps.db || getFirestore();
  const now = deps.now || nowIso();
  if (!state.enabled()) throw new ServiceError(503, 'online_stores_off', 'Domain requests aren’t available right now.');
  const venueId = venue.venueId || venue.id;
  const s = deps.state || await require('./onlineStoreService').stateFor(venue, { db, withOwner: true });
  if (s.online && s.status !== state.STATUS.APPROVED) throw new ServiceError(403, 'not_approved', 'Your store is still waiting for FavCircles to approve it. You can ask for a domain once it’s approved and on FavCircles Business.');
  if (!s.canRequestDomain) {
    throw new ServiceError(403, 'business_required', 'Your own domain comes with FavCircles Business once your first payment has gone through (not during a free period). Until then your site is at its favcircles.com address.');
  }
  if (venue.siteDomain) throw new ServiceError(409, 'has_domain', `Your store is already on ${venue.siteDomain}. To change it, email ${CONTACT}.`);
  const { domain, tld } = normalizeRequested(input && input.domain);
  const mine = await openFor(db, venueId);
  const waiting = mine.find((r) => OPEN.includes(r.status));
  if (waiting) throw new ServiceError(409, 'request_open', `You already asked for ${waiting.domain} and we’re on it. To change the name, email ${CONTACT}.`);
  const available = await (deps.looksAvailable || looksAvailable)(domain);
  if (available === false) throw new ServiceError(409, 'domain_taken', takenMessage(domain));
  const doc = {
    venueId: String(venueId), venueName: venue.venueName || venue.placeName || null, slug: venue.slug || null,
    userId: user.uid || user.id, email: user.email || null, displayName: user.displayName || null,
    domain, tld, available, note: clean(input && input.note, 300) || null,
    status: 'requested', adminNote: null, createdAt: now, updatedAt: now
  };
  const ref = await db.collection(COLLECTION).add(doc);
  const { alertAdmin } = deps.adminAlerts || require('../adminAlerts');
  await alertAdmin({
    key: `domain_request_${ref.id}`, minIntervalMs: 0,
    title: `Domain to register: ${domain} for ${doc.venueName || venueId}`,
    body: [
      `${doc.venueName || venueId} asked for ${domain}.`,
      `Looks available: ${available === true ? 'yes' : 'could not check'}`,
      `Owner: ${doc.displayName || '(no name)'} <${doc.email || 'no email'}>`,
      doc.note ? `Note: ${doc.note}` : null,
      '',
      'To do: register it in our account, then point it:',
      `  node scripts/store-domain.js add ${doc.slug || '<slug>'} www.${domain}`,
      `  node scripts/store-domain.js add ${doc.slug || '<slug>'} ${domain} --alias`,
      'Then mark it registered / live in the admin dashboard → Approvals → Domain requests.'
    ].filter((x) => x !== null).join('\n')
  });
  return { id: ref.id, domain, status: 'requested', available,
    message: `We’ve got your request for ${domain}. A person at FavCircles registers it and points it at your store, usually within a couple of business days, and emails you when it’s live. It isn’t reserved until then.` };
}

/** Every request (or one status), oldest first, for the dashboard. */
async function list({ status = null, limit = 200, db = getFirestore() } = {}) {
  const snap = await db.collection(COLLECTION).limit(limit).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r) => !status || r.status === status)
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

/** A person at FavCircles moves a request along; the owner is emailed when it's live or declined. */
async function setStatus(id, { status, note = null, adminUid = null }, deps = {}) {
  const db = deps.db || getFirestore();
  if (!STATUSES.includes(status)) throw new ServiceError(400, 'bad_status', `Status is one of: ${STATUSES.join(', ')}.`);
  const ref = db.collection(COLLECTION).doc(String(id));
  const doc = await ref.get();
  if (!doc.exists) throw new ServiceError(404, 'not_found', 'That request wasn’t found.');
  const row = doc.data();
  const now = deps.now || nowIso();
  const patch = { status, adminNote: clean(note, 500) || null, decidedBy: adminUid, updatedAt: now };
  await ref.update(patch);
  if (row.email && (status === 'live' || status === 'declined')) {
    const text = status === 'live'
      ? [`${row.domain} is live.`, '', `Your store’s website now opens at https://www.${row.domain}. Your favcircles.com address keeps working too.`, patch.adminNote ? `\n${patch.adminNote}` : null, '', 'Wesley, FavCircles']
      : [`About ${row.domain}:`, '', patch.adminNote || 'We couldn’t register that name.', '', `Reply to this email or ask your assistant for another name.`, '', 'Wesley, FavCircles'];
    const body = text.filter((x) => x !== null).join('\n');
    const send = deps.sendEmail || ((m) => require('../emailService').sendEmail(m));
    await Promise.resolve(send({ to: row.email, subject: status === 'live' ? `${row.domain} is live` : `About ${row.domain}`, text: body,
      html: `<div style="font:15px/1.6 -apple-system,Helvetica,Arial,sans-serif;white-space:pre-wrap">${require('../../utils/text').escapeHtml(body)}</div>` }))
      .catch((e) => console.warn('Domain request email failed:', e.message));
  }
  return { id: String(id), ...row, ...patch };
}

module.exports = { COLLECTION, TLDS, STATUSES, CONTACT, normalizeRequested, looksAvailable, check, forVenue, request, list, setStatus };
