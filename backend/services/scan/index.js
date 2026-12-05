// backend/services/scan/index.js — store-owner scans (Wes, 2026-10-20):
// a photo of the menu, the hours on the door, or a specials/event flyer
// becomes a DRAFT for the matching editor. Nothing is saved here; the owner
// checks it (unsure fields are flagged) and saves through the usual paths.
// Business tier, 20 scans per venue per day AND 25 per person per day across
// every store (dailyBudget 'aiScan' — any new paid scan must consume it too),
// every scan's spend logged.
const { getFirestore } = require('../../config/firebase');
const { ServiceError } = require('../../utils/serviceError');
const dailyBudget = require('../dailyBudget');
const images = require('./images');

const KINDS = {
  menu: () => require('./menuReader'),
  hours: () => require('./hoursReader'),
  flyer: () => require('./flyerReader')
};

/** Today in the venue's own zone (dates on a flyer without a year). */
const localToday = (timeZone) => {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'America/New_York' }).format(new Date()); }
  catch (e) { return new Date().toISOString().slice(0, 10); }
};

async function scan({ kind, images: raw, pdf, url, venue, userId, db = getFirestore(), fromUrl = require('./menuFromUrl').gather }) {
  const reader = KINDS[kind];
  if (!reader) throw new ServiceError(400, 'bad_kind', 'Choose what you’re scanning: a menu, hours or a flyer.');
  // A menu can come as a PDF instead of photos (2026-11-01), or from the
  // store's website (2026-12-05: its menu page, PDF or photo)
  if ((pdf || url) && kind !== 'menu') throw new ServiceError(400, 'pdf_menu_only', 'PDFs and web addresses work for menus. Photograph the hours or flyer instead.');
  let web = null;
  let prepared;
  if (url) {
    // Fetched before any allowance is spent: a page with no menu costs nothing
    web = await fromUrl(url);
    prepared = web.sources;
  } else {
    prepared = pdf ? [images.preparePdf(pdf)] : await images.prepare(kind === 'menu' ? raw : (raw || []).slice(0, 1));
  }
  const budget = await dailyBudget.consume('venueScan', venue.venueId);
  if (!budget.allowed) throw new ServiceError(429, 'scan_limit', `That’s ${budget.limit} scans today. Try again tomorrow.`);
  const personal = await dailyBudget.consume('aiScan', userId);
  if (!personal.allowed) throw new ServiceError(429, 'scan_limit', `That’s ${personal.limit} scans for you today. Try again tomorrow.`);
  const started = Date.now();
  const { draft, usage } = await reader().read(prepared, {
    referenceDate: localToday(venue.timeZone), ...(web ? { text: web.text, sourceUrl: web.sourceUrl } : {})
  });
  if (web && !draft.sections.length) {
    throw new ServiceError(422, 'menu_not_found', draft.notes || 'We couldn’t find a menu on that page. Try the address of the menu itself, its PDF, or scan photos of it.');
  }
  db.collection('scanUsage').add({
    venueId: venue.venueId, userId, kind, images: prepared.length, ...(pdf ? { pdfPages: prepared[0].pages } : {}),
    ...(web ? { sourceUrl: web.sourceUrl, pdfUrl: web.pdfUrl || null, textChars: (web.text || '').length } : {}),
    ...usage, ms: Date.now() - started, at: new Date().toISOString()
  }).catch(() => {});
  return { kind, draft, truncated: !!usage.truncated, ...(web ? { source: { url: web.sourceUrl, pdfUrl: web.pdfUrl || null } } : {}) };
}

module.exports = { KINDS, scan, localToday };
