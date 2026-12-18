// backend/utils/photoUrl.js
//
// A photo address a client hands us to keep on a place (addPhotos on an
// edit, photos on a save). It is later written into pages and shown to other
// people, so it must be a plain https address and nothing else: no quotes,
// angle brackets, backslashes, whitespace or control characters, and it must
// parse as https (security audit 2026-12-18). It need NOT be in our own
// bucket: venue photos legitimately come from Google's and Apple's hosts.

const MAX_LENGTH = 2000;
// eslint-disable-next-line no-control-regex
const UNSAFE = /["'`<>\\\s\u0000-\u001f\u007f-\u009f]/;

/** Whether `value` is a string that is a plain https address. Pure. */
function isSafePhotoUrl(value) {
  if (typeof value !== 'string' || !value || value.length > MAX_LENGTH || UNSAFE.test(value)) return false;
  let url;
  try { url = new URL(value); } catch (e) { return false; }
  return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
}

/** The strings of `list` that are safe photo addresses, unchanged and in order; [] for anything else. Pure. */
const safePhotoUrls = (list) => (Array.isArray(list) ? list.filter(isSafePhotoUrl) : []);

/**
 * A whole `photos` array from a client: strings (and `{ url }` entries) whose
 * address is safe stay; an entry in `keep` (what the doc already holds) stays
 * whatever it is, so an echo of old data is never an edit. Pure.
 */
function safePhotoList(list, keep = []) {
  if (!Array.isArray(list)) return [];
  const known = new Set((Array.isArray(keep) ? keep : []).map((entry) => JSON.stringify(entry)));
  return list.filter((entry) => {
    if (known.has(JSON.stringify(entry))) return true;
    if (typeof entry === 'string') return isSafePhotoUrl(entry);
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    // An object entry (a photo with attribution) is dropped only for an
    // address that is there and unsafe; one with no address field we know
    // is left alone rather than guessed at
    const addresses = ['url', 'photoUrl', 'uri', 'thumbnailUrl'].map((key) => entry[key]).filter((value) => value !== undefined && value !== null);
    return addresses.every(isSafePhotoUrl);
  });
}

module.exports = { isSafePhotoUrl, safePhotoUrls, safePhotoList };
