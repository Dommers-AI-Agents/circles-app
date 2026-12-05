// backend/services/nfcStickerService.js
// NFC stickers (2026-11-01): the store owner writes the store's window link
// onto cheap NFC tags (coasters, table stands, the counter) from Manage Store.
// Each sticker gets a tag on the link, /s/<windowCode>?t=<tag>, so a tap opens
// the store's own App Clip card (Apple matches the /s/<code> prefix) and the
// store sees which sticker gets tapped.
//
// Two kinds (Wes, 2026-11-05: "both window and register"): a WINDOW sticker
// (Love it here? Save us — table tents, coasters, the window) and a REGISTER
// sticker (earn points — the counter only, like the printed register card).
// A REGISTER sticker ("Points" in the app) carries the WINDOW code too, so it
// never goes stale and can be locked (2026-11-20, Favvy: no live store has a
// register code). Points come from the sticker's kind, not the code: a window
// scan carrying a register sticker's tag pays the visit like a register card
// (rewardScanController, pointsStickerTag). Stickers written with the old
// register code still open the register flow and still count.
//
// Record on the venue: nfcStickers.<tag> =
//   { label, kind, createdAt, taps, lastTapAt, writtenAt, writtenCode, writes, locked }

const { getFirestore, FieldValue } = require('../config/firebase');
const { STICKER_COLLECTIONS } = require('../models/StickerModels');
const { ServiceError } = require('../utils/serviceError');
const { clean } = require('../utils/text');
const rewardService = require('./rewardService');

const MAX_STICKERS = 200;
const TAG_MAX = 24;
const LABEL_MAX = 40;

/// "Table 7" → "table-7". The tag is a URL piece and a Firestore field path
/// key, so only [a-z0-9-] survives. Nothing usable → null.
function tagKey(raw) {
  if (typeof raw !== 'string') return null;
  const tag = raw.toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, TAG_MAX)
    .replace(/-+$/, '');
  return tag || null;
}

const KINDS = ['window', 'register'];
const kindOf = (record) => (record && record.kind === 'register' ? 'register' : 'window');
// Every sticker carries the window code now (kind no longer picks the code)
const codeFor = (venue) => venue.windowCode;

/// The path a points sticker adds after the store's code (Wes, 2026-12-05):
/// /s/<windowCode>/p?t=<tag>. Apple picks the App Clip card by the link's
/// address, so its own address gets its own card, "Love it here? Save us.
/// Earn points!" (appClipExperienceService 'points'), instead of the window
/// card. The scan itself goes by the tag, as before.
const POINTS_PATH = 'p';

/// The link written onto the sticker: the window code (plus /p for a points
/// sticker) and its tag
function stickerLink(venue, tag) {
  const record = (venue.nfcStickers || {})[tag];
  const points = record && kindOf(record) === 'register';
  return `${rewardService.stickerUrl(codeFor(venue))}${points ? `/${POINTS_PATH}` : ''}?t=${tag}`;
}

/// The address a store's points card answers for, /s/<windowCode>/p
function pointsCardLink(venue) {
  const code = codeFor(venue);
  return code ? `${rewardService.stickerUrl(code)}/${POINTS_PATH}` : null;
}

/// The tag every Totem carries (its QR label and its NFC): a points tag at
/// every store, no sticker entry needed (Wes, 2026-12-05: the labels were
/// printed as ?t=totem, but no store had a "totem" points sticker, so they
/// scanned like the window code and paid nothing). Totems sit at the counter.
const TOTEM_TAG = 'totem';

/// The store has a points sticker or a printed Totem (so a points card is worth publishing)
function hasPointsSticker(venue) {
  if (venue && venue.totemLabelsPrintedAt) return true;
  return Object.values((venue && venue.nfcStickers) || {}).some((s) => kindOf(s) === 'register');
}

/// The tag when it names one of this store's register (points) stickers,
/// else null. A window-code scan carrying it pays the visit.
function pointsStickerTag(venue, rawTag) {
  const tag = tagKey(rawTag);
  if (!venue || !tag) return null;
  const record = (venue.nfcStickers || {})[tag];
  // A store's own "totem" entry, if it made one as a window sticker, wins
  if (tag === TOTEM_TAG && !record) return tag;
  return record && kindOf(record) === 'register' ? tag : null;
}

/// A tag not yet used on this venue: "table-7", then "table-7-2", …
function uniqueTag(base, taken) {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, TAG_MAX - suffix.length).replace(/-+$/, '')}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function listStickers(venue) {
  return Object.entries(venue.nfcStickers || {})
    .map(([tag, s]) => ({
      tag,
      label: s.label || tag,
      kind: kindOf(s),
      url: stickerLink(venue, tag),
      // Written with another code (a replaced window code, or an old
      // register-code sticker): write it again to get the lasting link
      // (or a points sticker written before points got their own address,
      // 2026-12-05: it still pays, but shows the window card)
      needsRewrite: !!(s.writtenCode && String(s.writtenCode).toUpperCase() !== String(codeFor(venue) || '').toUpperCase())
        || (kindOf(s) === 'register' && !!s.writtenAt && s.writtenPath !== POINTS_PATH),
      taps: s.taps || 0,
      lastTapAt: s.lastTapAt || null,
      createdAt: s.createdAt || null,
      writtenAt: s.writtenAt || null,
      writes: s.writes || 0,
      locked: s.locked === true
    }))
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
}

const venueRef = (venueId) => getFirestore().collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(venueId);

async function createSticker(venue, rawLabel, rawKind = 'window') {
  const kind = KINDS.includes(rawKind) ? rawKind : 'window';
  if (!codeFor(venue)) {
    throw new ServiceError(400, 'NO_WINDOW_CODE', 'This store has no window code yet');
  }
  const label = clean(rawLabel, LABEL_MAX);
  if (!label) throw new ServiceError(400, 'LABEL_REQUIRED', 'Name the sticker, like "Table 7"');
  const existing = venue.nfcStickers || {};
  if (Object.keys(existing).length >= MAX_STICKERS) {
    throw new ServiceError(400, 'TOO_MANY_STICKERS', `A store can have up to ${MAX_STICKERS} stickers`);
  }
  const tag = uniqueTag(tagKey(label) || 'sticker', new Set(Object.keys(existing)));
  const record = { label, kind, createdAt: new Date().toISOString(), taps: 0 };
  await venueRef(venue.venueId).update({ [`nfcStickers.${tag}`]: record });
  // The store's first points sticker: publish its points card now, not at
  // the nightly card job
  if (kind === 'register' && !hasPointsSticker(venue)) {
    require('./appClipExperienceService').publishNewVenueQuiet(venue.venueId);
  }
  return listStickers({ ...venue, nfcStickers: { ...existing, [tag]: record } }).find((s) => s.tag === tag);
}

function requireSticker(venue, rawTag) {
  const tag = tagKey(rawTag);
  if (!tag || !(venue.nfcStickers || {})[tag]) throw new ServiceError(404, 'STICKER_NOT_FOUND', 'Sticker not found');
  return tag;
}

/// The phone wrote (and maybe locked) a sticker with this tag's link
async function markWritten(venue, rawTag, { locked = false } = {}) {
  const tag = requireSticker(venue, rawTag);
  const update = {
    [`nfcStickers.${tag}.writtenAt`]: new Date().toISOString(),
    [`nfcStickers.${tag}.writtenCode`]: codeFor(venue) || null,
    [`nfcStickers.${tag}.writtenPath`]: kindOf(venue.nfcStickers[tag]) === 'register' ? POINTS_PATH : null,
    [`nfcStickers.${tag}.writes`]: FieldValue.increment(1)
  };
  if (locked) update[`nfcStickers.${tag}.locked`] = true;
  await venueRef(venue.venueId).update(update);
}

async function renameSticker(venue, rawTag, rawLabel) {
  const tag = requireSticker(venue, rawTag);
  const label = clean(rawLabel, LABEL_MAX);
  if (!label) throw new ServiceError(400, 'LABEL_REQUIRED', 'Name the sticker, like "Table 7"');
  await venueRef(venue.venueId).update({ [`nfcStickers.${tag}.label`]: label });
}

/// Stops counting it (and a points sticker stops paying: its tag is gone).
/// The sticker itself still opens the store: its link is the window code.
async function deleteSticker(venue, rawTag) {
  const tag = requireSticker(venue, rawTag);
  await venueRef(venue.venueId).update({ [`nfcStickers.${tag}`]: FieldValue.delete() });
}

/// One tap on a sticker: `code` is the code the link carried. It counts only
/// for a tag the store made, carrying one of the store's codes (the window
/// code, or the register code an older register sticker was written with),
/// so a typed URL can't fill the venue doc with junk. Never throws.
async function recordTap(venue, code, rawTag) {
  const tag = tagKey(rawTag);
  if (!venue || !tag || !(venue.nfcStickers || {})[tag]) return false;
  const carried = String(code || '').toUpperCase();
  const accepted = [venue.windowCode, kindOf(venue.nfcStickers[tag]) === 'register' ? venue.registerCode : null]
    .filter(Boolean).map((c) => String(c).toUpperCase());
  if (!accepted.includes(carried)) return false;
  try {
    await venueRef(venue.venueId).update({
      [`nfcStickers.${tag}.taps`]: FieldValue.increment(1),
      [`nfcStickers.${tag}.lastTapAt`]: new Date().toISOString()
    });
    rewardService.incrementVenueStats(venue.venueId, 'nfcTaps');
    return true;
  } catch (error) {
    console.error(`⚠️ NFC sticker tap not counted (${venue.venueId}/${tag}):`, error.message);
    return false;
  }
}

module.exports = {
  MAX_STICKERS, TAG_MAX, LABEL_MAX,
  KINDS, POINTS_PATH, TOTEM_TAG, tagKey, uniqueTag, stickerLink, pointsCardLink, hasPointsSticker, listStickers, pointsStickerTag,
  createSticker, markWritten, renameSticker, deleteSticker, recordTap
};
