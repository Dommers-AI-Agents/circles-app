// A store setup code's own App Clip card (Wes, 2026-12-16: the owner he
// wrote to saw the shared /q card, "Saw it on their phone? Save it."). Apple
// matches the longest registered link, so a card at
// https://api.favcircles.com/q/<CODE> beats the shared /q card for that code:
// "<First>, your store is here" / "Turn your regulars into your best marketing."
// over the store's own photo, the store's name big.
//
// Made when the code is made. Once the code is used (or it expired) the card
// is retired and the shared card serves again, because after that the code
// opens the store's save-and-earn page for customers. Record on the code's
// scanActions doc: appClipCard: { id, imageId, link, title, subtitle, status,
// fingerprint, syncedAt, removed } (the same shape friend coins use).

const crypto = require('crypto');
const asc = require('./appStoreConnect/ascClient');
const { getFirestore } = require('../config/firebase');
const cards = require('./appClipExperienceService');

// Bump when the picture's look changes
const LOOK = 1;
const COLLECTION = 'scanActions';
const linkFor = (code) => `https://api.favcircles.com/q/${code}`;

/** The owner card's venue-shaped input for copyFor/headerImagePNG. Pure. */
function ownerCardVenue(code) {
  const store = code.store || {};
  const firstName = String(code.ownerName || '').trim().split(/\s+/)[0] || '';
  return { venueName: store.name || '', ownerSetup: { firstName }, venueId: `setup-${code.code || ''}` };
}

/** Whether the code still waits for its owner (the card is for them). Pure. */
function waitsForOwner(code, now = Date.now()) {
  if (!code || code.kind !== 'storeSetup' || code.deletedAt || code.redeemedBy) return false;
  return !code.expiresAt || Date.parse(code.expiresAt) > now;
}

async function coverFor(db, code) {
  const store = code.store || {};
  if (!store.globalPlaceId) return null;
  const doc = await db.collection('globalPlaces').doc(String(store.globalPlaceId)).get();
  if (!doc.exists) return null;
  const v = doc.data();
  const photo = (Array.isArray(v.photos) ? v.photos : []).map((p) => (typeof p === 'string' ? p : p && p.url)).find((u) => /^https:\/\//.test(u || ''));
  return v.coverPhotoUrl || photo || null;
}

const fingerprintOf = (copy, coverUrl) =>
  crypto.createHash('md5').update([copy.title, copy.subtitle, copy.name, ...copy.hook, coverUrl || '', `v${LOOK}`].join('|')).digest('hex');

/**
 * Publishes, refreshes or retires the code's card to match the code.
 * `dryRun` returns the words without touching App Store Connect.
 */
async function syncStoreSetupCard(codeId, { dryRun = false, force = false, db = getFirestore(), now = Date.now() } = {}) {
  const ref = db.collection(COLLECTION).doc(codeId);
  const doc = await ref.get();
  if (!doc.exists || doc.data().kind !== 'storeSetup') throw new Error(`No store setup code ${codeId}`);
  const code = { code: codeId, ...doc.data() };
  const venue = ownerCardVenue(code);
  const copy = cards.copyFor(venue, 'window');
  const link = linkFor(codeId);
  const current = code.appClipCard || null;
  const open = waitsForOwner(code, now);
  if (dryRun) return { dryRun: true, link, title: copy.title, subtitle: copy.subtitle, open, existing: current ? current.id : null };
  if (!asc.configured()) return { skipped: 'not configured' };

  if (!open) {
    if (current && current.id && !current.removed) {
      await cards.removeExperience(current.id);
      await ref.set({ appClipCard: { ...current, removed: true, syncedAt: new Date().toISOString() } }, { merge: true });
      return { removed: current.id };
    }
    return { unchanged: 'not open' };
  }
  const coverUrl = await coverFor(db, code);
  const fingerprint = fingerprintOf(copy, coverUrl);
  if (current && current.fingerprint === fingerprint && !current.removed && !force) return { unchanged: current.id };

  const image = await cards.headerImagePNG(venue, 'window', coverUrl);
  const imageId = await cards.uploadHeaderImage(image, `setup-${codeId}-v${LOOK}-1800x1200.jpg`);
  const target = (current && current.id) ? current : await cards.findExperienceByLink(link);
  let id; let status;
  if (target) {
    if (target.title !== copy.title || target.subtitle !== copy.subtitle || target.removed || target.status === 'REMOVED') {
      await cards.updateExperienceWords({ id: target.id, title: copy.title, subtitle: copy.subtitle });
    }
    const data = await cards.updateExperienceImage({ id: target.id, imageId, status: target.status });
    id = data.id; status = data.attributes.status;
  } else {
    const data = await cards.createExperience({ link, title: copy.title, subtitle: copy.subtitle, imageId,
      businessCategory: cards.businessCategoryFor({ venueName: venue.venueName, category: (code.store || {}).category }) });
    id = data.id; status = data.attributes.status;
  }
  const record = { id, imageId, link, title: copy.title, subtitle: copy.subtitle, status, fingerprint, removed: false, syncedAt: new Date().toISOString() };
  await ref.set({ appClipCard: record }, { merge: true });
  return { published: id, status, title: copy.title, subtitle: copy.subtitle };
}

/** Fire-and-forget for request handlers: a card that lags never fails making or using a code. */
function syncStoreSetupCardQuiet(codeId) {
  if (!asc.configured() || !codeId) return;
  syncStoreSetupCard(codeId).catch((error) => console.error('⚠️ Store setup App Clip card failed:', codeId, error.message));
}

module.exports = { syncStoreSetupCard, syncStoreSetupCardQuiet, ownerCardVenue, waitsForOwner, LOOK };
