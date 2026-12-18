// backend/utils/imageSniff.js
//
// What kind of picture a file really is, read from its first bytes. Used
// where this server relays a stored file from its own host (the postcard
// image, routes/postcardPublicRoutes): the type it answers with is the one
// the bytes show, never whatever the storage server said, so a file that is
// not a picture is never served as a page from our origin.

/** The only types a relayed picture is served as. */
const RELAYED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/gif'];

const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs', 'mif1', 'msf1']);

/** "image/jpeg" | "image/png" | "image/webp" | "image/heic" | "image/gif", or null. Pure. */
function sniffImageType(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  const ascii = (from, to) => bytes.toString('latin1', from, to);
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(4, 8) === 'ftyp' && HEIC_BRANDS.has(ascii(8, 12))) return 'image/heic';
  return null;
}

/** "Image/JPEG; charset=x" → "image/jpeg" (no parameters); '' when there is none. Pure. */
const bareContentType = (header) => String(header || '').split(';')[0].trim().toLowerCase();

/**
 * The type to relay a fetched picture as, or null when it must not be
 * relayed (415). The bytes decide: a picture always starts with its own
 * signature, so a file that doesn't is refused whatever the storage server
 * called it (and one stored as application/octet-stream is still served as
 * the picture it is). Pure.
 */
function relayedImageType(bytes, declared) {
  const seen = sniffImageType(bytes);
  if (seen) return seen;
  // A HEIC whose brand we don't list still names itself as an ISO media file
  const type = bareContentType(declared);
  if (type === 'image/heic' && Buffer.isBuffer(bytes) && bytes.length >= 12 && bytes.toString('latin1', 4, 8) === 'ftyp') return 'image/heic';
  return null;
}

module.exports = { RELAYED_IMAGE_TYPES, sniffImageType, bareContentType, relayedImageType };
