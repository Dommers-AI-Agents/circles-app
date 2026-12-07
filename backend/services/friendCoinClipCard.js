// A friend coin's own App Clip card (Wes, 2026-12-07: "Wouldn't it be better to have the message
// more personalized? Like Brittany wants to connect with you ... See their favorite places and
// share yours"). Apple matches the longest registered link, so a card at
// https://api.favcircles.com/q/<CODE> beats the shared /q card ("Save this place") for that coin.
//
// Made when the coin is made; switched off with the coin (Apple has no delete: `removed`), and
// back on with it. Record on the coin's scanActions doc:
//   appClipCard: { id, imageId, link, title, subtitle, status, fingerprint, syncedAt, removed }
// The fingerprint (words · photo · look) makes a republish idempotent.

const crypto = require('crypto');
const sharp = require('sharp');
const asc = require('./appStoreConnect/ascClient');
const { getFirestore } = require('../config/firebase');
const cards = require('./appClipExperienceService');

const { W, H, SERIF, esc, clip, TITLE_MAX, SUBTITLE_MAX } = cards;
// Bump when the picture's look changes
const LOOK = 1;
const COLLECTION = 'scanActions';
const linkFor = (code) => `https://api.favcircles.com/q/${code}`;

/** Pure: the card's words for the coin's owner. Long names fall back to words without the name. */
function friendCoinCopy(firstName) {
  const name = String(firstName || '').trim().replace(/\s+/g, ' ');
  const title = name && `${name} wants to connect`.length <= TITLE_MAX ? `${name} wants to connect` : 'A friend wants to connect';
  const named = `See ${name}’s favorite places and share yours.`;
  const subtitle = name && named.length <= SUBTITLE_MAX ? named : 'See their favorite places and share yours.';
  // The picture: the clip tour's own words for the map stop
  const hook = name && name.length <= 12 ? [`${name}’s map.`, 'Now yours too.'] : ['Their map.', 'Now yours too.'];
  return { title, subtitle, hook };
}

async function photoCircle(photoUrl, size) {
  if (!photoUrl) return null;
  try {
    const res = await fetch(photoUrl, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const mask = Buffer.from(`<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`);
    return await sharp(buf).resize(size, size, { fit: 'cover', position: 'attention' })
      .composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
  } catch (error) {
    console.warn('⚠️ Friend coin card: photo unavailable, drawing the initial:', error.message);
    return null;
  }
}

/// 1800×1200 JPEG: the charcoal map of the other cards, the hook in serif on the left, and on the
/// right the owner's photo in a gold ring with three pins round it (clear of Apple's close button).
async function friendCoinHeaderJPEG({ firstName, photoUrl }) {
  const { hook } = friendCoinCopy(firstName);
  const D = 460; const CX = 1370; const CY = 640;
  const photo = await photoCircle(photoUrl, D);
  const initial = esc((String(firstName || '').trim()[0] || '★').toUpperCase());
  const size = cards.hookFontSize(Math.max(...hook.map((l) => l.length)));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${cards.charcoalSVG}
  <path d="M1020,1080 C1080,960 1120,900 ${CX - 250},${CY + 120}" fill="none" stroke="#ffffff" stroke-opacity="0.4" stroke-width="4" stroke-dasharray="16 14"/>
  <path d="M${CX + 240},${CY - 160} C1700,380 1690,300 1640,250" fill="none" stroke="#ffffff" stroke-opacity="0.4" stroke-width="4" stroke-dasharray="16 14"/>
  ${cards.mapPin(1020, 1060, 0.8, '#C8442F')}${cards.mapPin(1640, 260, 0.8, '#6A8F3C')}${cards.mapPin(CX + 250, CY + 250, 0.95, '#D9A62E')}
  <circle cx="${CX}" cy="${CY}" r="${D / 2 + 16}" fill="#F6C945"/>
  <circle cx="${CX}" cy="${CY}" r="${D / 2}" fill="#2E333B"/>
  ${photo ? '' : `<text x="${CX}" y="${CY + 70}" text-anchor="middle" font-family="${SERIF}" font-weight="bold" font-size="220" fill="#F6C945">${initial}</text>`}
  <text x="130" y="560" font-family="${SERIF}" font-weight="bold" font-size="${Math.min(size, 120)}" fill="#ffffff">${esc(hook[0])}</text>
  <text x="130" y="730" font-family="${SERIF}" font-weight="bold" font-size="${Math.min(size, 120)}" fill="#F6C945">${esc(hook[1])}</text>
</svg>`;
  const layers = [{ input: Buffer.from(svg) }];
  if (photo) layers.push({ input: photo, left: CX - D / 2, top: CY - D / 2 });
  return sharp({ create: { width: W, height: H, channels: 3, background: '#1B1E24' } })
    .composite(layers).jpeg({ quality: 88 }).toBuffer();
}

const fingerprintOf = (copy, photoUrl) =>
  crypto.createHash('md5').update([copy.title, copy.subtitle, ...copy.hook, photoUrl || '', `v${LOOK}`].join('|')).digest('hex');

/**
 * Publishes (or refreshes, or retires) the coin's card to match the coin: on when the coin is on,
 * removed when it's switched off. `dryRun` returns the words without touching App Store Connect.
 */
async function syncFriendCoinCard(code, { dryRun = false, force = false, db = getFirestore() } = {}) {
  const ref = db.collection(COLLECTION).doc(code);
  const doc = await ref.get();
  if (!doc.exists || doc.data().kind !== 'friendCoin') throw new Error(`No friend coin ${code}`);
  const coin = doc.data();
  const ownerDoc = await db.collection('users').doc(String(coin.userId)).get();
  const owner = ownerDoc.exists ? ownerDoc.data() : {};
  const firstName = String(owner.displayName || coin.name || '').trim().split(/\s+/)[0] || coin.name;
  const photoUrl = owner.profilePicture || null;
  const copy = friendCoinCopy(firstName);
  const link = linkFor(code);
  const current = coin.appClipCard || null;
  if (dryRun) return { dryRun: true, link, ...copy, photo: !!photoUrl, existing: current ? current.id : null, active: coin.active !== false };
  if (!asc.configured()) return { skipped: 'not configured' };

  if (coin.active === false) {
    if (current && current.id && !current.removed) {
      await cards.removeExperience(current.id);
      await ref.set({ appClipCard: { ...current, removed: true, syncedAt: new Date().toISOString() } }, { merge: true });
      return { removed: current.id };
    }
    return { unchanged: 'off' };
  }
  const fingerprint = fingerprintOf(copy, photoUrl);
  if (current && current.fingerprint === fingerprint && !current.removed && !force) return { unchanged: current.id };

  const image = await friendCoinHeaderJPEG({ firstName, photoUrl });
  const imageId = await cards.uploadHeaderImage(image, `coin-${code}-v${LOOK}-1800x1200.jpg`);
  const target = (current && current.id) ? current : await cards.findExperienceByLink(link);
  let id; let status;
  if (target) {
    if (target.title !== copy.title || target.subtitle !== copy.subtitle || target.removed || target.status === 'REMOVED') {
      await cards.updateExperienceWords({ id: target.id, title: copy.title, subtitle: copy.subtitle });
    }
    const data = await cards.updateExperienceImage({ id: target.id, imageId, status: target.status });
    id = data.id; status = data.attributes.status;
  } else {
    const data = await cards.createExperience({ link, title: copy.title, subtitle: copy.subtitle, imageId, businessCategory: 'FOOD_AND_DRINK' });
    id = data.id; status = data.attributes.status;
  }
  const record = { id, imageId, link, title: copy.title, subtitle: copy.subtitle, status, fingerprint, removed: false, syncedAt: new Date().toISOString() };
  await ref.set({ appClipCard: record }, { merge: true });
  return { published: id, status, title: copy.title, subtitle: copy.subtitle };
}

/** Fire-and-forget for request handlers: a card that lags never fails making or switching a coin. */
function syncFriendCoinCardQuiet(code) {
  if (!asc.configured() || !code) return;
  syncFriendCoinCard(code).catch((error) => console.error('⚠️ Friend coin App Clip card failed:', code, error.message));
}

module.exports = { friendCoinCopy, friendCoinHeaderJPEG, syncFriendCoinCard, syncFriendCoinCardQuiet, LOOK };
