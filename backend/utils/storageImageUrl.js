// backend/utils/storageImageUrl.js
//
// ONE rule for "this URL is a file in our own storage bucket".
//
// The app uploads a picture, then hands its URL back to stamp into a
// postcard, an event, a club post, a dog's profile, a store page. Those URLs
// are later shown to other people and, for postcards, fetched by this server
// and served from our own host (routes/postcardPublicRoutes), so they must
// name a file in OUR bucket and nothing else.
//
// The check used to be `url.startsWith('https://storage.googleapis.com/<bucket>/')`.
// A prefix on the raw text is not a path: ".../<bucket>/../<someone-else's-bucket>/x.html"
// starts with the prefix and names another customer's file once the address
// is resolved (security review 2026-12-18). The storage HOSTS serve every
// Google customer's buckets, so the bucket is part of the rule.
//
// Here the address is parsed the way a browser or fetch() parses it, and the
// rule is applied to the result:
//   * https, no user/password, no port, one of the two storage hosts exactly;
//   * the resolved path sits under our bucket, with a file named after it;
//   * no ".." step survives, written plainly or percent-encoded ("%2e%2e",
//     or hidden behind an encoded slash, "..%2f"): an uploaded file's name
//     never has one. "%2F" itself is normal: Firebase download links carry
//     the file's folders that way (/o/postcards%2Fuid%2Fcard.jpg).

const FIREBASE_HOST = 'firebasestorage.googleapis.com';
const GCS_HOST = 'storage.googleapis.com';

/** The bucket uploads go to, by the same order services/storage.js uses; null when none is configured. */
function uploadBucketName(env = process.env) {
  return env.FIREBASE_STORAGE_BUCKET
    || env.GCS_BUCKET_NAME
    || (env.FIREBASE_PROJECT_ID ? `${env.FIREBASE_PROJECT_ID}.appspot.com` : null);
}

const prefixFor = (host, bucket) => (host === FIREBASE_HOST ? `/v0/b/${bucket}/o/` : `/${bucket}/`);

/**
 * The parsed address when `value` names a file in one of `buckets` on one of
 * `hosts`; null for anything else. Pure. Fetch the result's `.href`, never
 * the text that was passed in.
 * @param {string} value
 * @param {{ buckets?: string[], hosts?: string[] }} [options]
 *   buckets: default the upload bucket (none configured = nothing is allowed);
 *   hosts: default both storage hosts.
 * @returns {URL|null}
 */
function parseStorageImageUrl(value, { buckets = [uploadBucketName()], hosts = [FIREBASE_HOST, GCS_HOST] } = {}) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  // Backslashes, spaces and control characters: a browser and this check must read the same address
  // eslint-disable-next-line no-control-regex
  if (!text || /[\\\s\u0000-\u001f\u007f]/.test(text)) return null;
  let u;
  try { u = new URL(text); } catch (e) { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  if (!hosts.includes(host)) return null;
  const names = buckets.filter((b) => typeof b === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{1,220}$/.test(b));
  const prefix = names.map((bucket) => prefixFor(host, bucket)).find((p) => u.pathname.startsWith(p) && u.pathname.length > p.length);
  if (!prefix) return null;
  // What the storage server reads once it decodes the path: no ".." step, no backslash
  let decoded;
  try { decoded = decodeURIComponent(u.pathname); } catch (e) { return null; }
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(decoded)) return null;
  if (decoded.split('/').some((step) => step === '..' || step === '.')) return null;
  return u;
}

/** Whether `value` names a file in our own storage bucket (see parseStorageImageUrl). Pure. */
const isStorageImageUrl = (value, options) => parseStorageImageUrl(value, options) !== null;

module.exports = { parseStorageImageUrl, isStorageImageUrl, uploadBucketName, FIREBASE_HOST, GCS_HOST };
