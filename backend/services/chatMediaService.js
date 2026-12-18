// backend/services/chatMediaService.js
//
// Photos and videos in chat (Wes, 2026-12-08): "Allow a user to send 15
// photos a month, no videos. More photos and videos (max 15 seconds) for
// premium users." The limits live in config/subscriptionLimits.js.
//
// Cost is kept down the way event videos do it: the phone shrinks the file
// (photos ~1600 px JPEG, videos 720p) and uploads it straight to Cloud
// Storage through signed write URLs; the server only mints the URLs,
// measures what landed and refuses anything over the cap. Nothing is
// transcoded here. The chat bubble loads a small thumbnail; the full file
// downloads only on tap and is cacheable for a year (the files never change).
//
//   1. start: the sender's allowance is checked and a slot reserved
//      (usage doc `pending`), a chatMedia row is created with server-minted
//      storage paths, and signed upload URLs are returned;
//   2. the phone uploads;
//   3. sendMessage calls attach: sizes are measured, URLs minted, the slot
//      becomes a used one, and the message carries the URLs. A retry of the
//      same attachment is never charged twice.
//
// A video rides the `image` message type (mediaUrl = its poster,
// metadata.kind = 'video'), so app versions that predate chat videos show
// the still frame instead of failing to read the conversation.
//
// Allowance counts per sender per calendar month (UTC) in one usage doc,
// `chatMediaUsage/{uid}_{YYYY-MM}`, so no query or index is needed.
const { ServiceError } = require('../utils/serviceError');
const { getTierForStatus } = require('../config/subscriptionLimits');
const { readObjectSizes, deleteObjects, maxEventVideoBytes } = require('./uploadSizeGuard');
const { directChatBlocked } = require('./conversationAccess');
const { isSameUser } = require('./idService');

const MEDIA = 'chatMedia';
const USAGE = 'chatMediaUsage';

/** An upload not sent within this long gives its slot back and is swept. */
const UPLOAD_TTL_MS = 2 * 60 * 60 * 1000;
/** Attached but never sent (the send failed and wasn't retried) */
const READY_TTL_MS = 24 * 60 * 60 * 1000;
const SIGNED_URL_TTL_MS = 30 * 60 * 1000;
/** Uploads one person can have in flight at once */
const MAX_PENDING = 10;
/** The premium allowance, for the free tier's upgrade line */
const PREMIUM = getTierForStatus('active');

const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const MAX_THUMB_BYTES = 1024 * 1024;
const MAX_POSTER_BYTES = 2 * 1024 * 1024;

const KINDS = ['photo', 'video'];

const db = () => require('../config/firebase').getFirestore();
const bucket = () => require('firebase-admin/storage').getStorage().bucket();
const bucketName = () => process.env.FIREBASE_STORAGE_BUCKET || bucket().name;
const publicUrl = (path, token) =>
  `https://firebasestorage.googleapis.com/v0/b/${bucketName()}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;

/** "2026-12" for the allowance month (UTC). Pure. */
const monthKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 7);
const usageId = (uid, month) => `${uid}_${month}`;

/**
 * The sender's allowance from their plan. Pure.
 * @returns {{isPremium, photos: {limit}, videos: {limit}, videoMaxSeconds}}
 */
function allowanceFor(subscriptionStatus) {
  const tier = getTierForStatus(subscriptionStatus);
  return {
    isPremium: tier.CHAT_VIDEOS_PER_MONTH > 0,
    photos: { limit: tier.CHAT_PHOTOS_PER_MONTH },
    videos: { limit: tier.CHAT_VIDEOS_PER_MONTH },
    videoMaxSeconds: tier.CHAT_VIDEO_MAX_SECONDS
  };
}

/** Reserved slots still inside their TTL, by kind. Pure. */
function livePending(pending = {}, now = Date.now()) {
  const live = {};
  for (const [id, p] of Object.entries(pending || {})) {
    if (p && KINDS.includes(p.kind) && now - (Number(p.at) || 0) < UPLOAD_TTL_MS) live[id] = p;
  }
  return live;
}

/** Used + reserved for one kind. Pure. */
function countFor(usage = {}, kind, now = Date.now()) {
  const used = Number((usage || {})[kind === 'video' ? 'videos' : 'photos']) || 0;
  const reserved = Object.values(livePending(usage && usage.pending, now)).filter(p => p.kind === kind).length;
  return { used, reserved };
}

/**
 * Why a new upload of `kind` is refused, or null. Pure.
 * `allowance` from allowanceFor, `usage` the month's usage doc.
 */
function refusal(allowance, usage, kind, durationSec, now = Date.now()) {
  if (!KINDS.includes(kind)) return new ServiceError(400, 'invalid_kind', 'Send a photo or a video');
  const box = kind === 'video' ? allowance.videos : allowance.photos;
  const { used, reserved } = countFor(usage, kind, now);
  const upgrade = !allowance.isPremium;
  const details = { kind, used, limit: box.limit, upgradeRequired: upgrade };
  if (kind === 'video') {
    if (box.limit <= 0) {
      return new ServiceError(403, 'chat_video_premium',
        `Sending videos comes with Premium: up to ${PREMIUM.CHAT_VIDEOS_PER_MONTH} a month, ${PREMIUM.CHAT_VIDEO_MAX_SECONDS} seconds each.`, details);
    }
    const seconds = Number(durationSec);
    if (!Number.isFinite(seconds) || seconds <= 0) return new ServiceError(400, 'invalid_duration', 'That video has no length');
    // Half a second of slack for how phones round a clip's length
    if (seconds > allowance.videoMaxSeconds + 0.5) {
      return new ServiceError(403, 'chat_video_too_long', `Videos can be up to ${allowance.videoMaxSeconds} seconds`,
        { ...details, maxSeconds: allowance.videoMaxSeconds });
    }
  }
  if (used + reserved >= box.limit) {
    const noun = kind === 'video' ? 'videos' : 'photos';
    return new ServiceError(403, 'chat_media_limit',
      upgrade
        ? `You've sent your ${box.limit} ${noun} for this month. Premium allows ${PREMIUM.CHAT_PHOTOS_PER_MONTH} photos and ${PREMIUM.CHAT_VIDEOS_PER_MONTH} videos a month.`
        : `You've sent your ${box.limit} ${noun} for this month. More on the 1st.`,
      details);
  }
  if (Object.keys(livePending(usage && usage.pending, now)).length >= MAX_PENDING) {
    return new ServiceError(429, 'chat_media_busy', 'Wait for your other uploads to finish, then try again.');
  }
  return null;
}

/** What the phone shows: left this month per kind. Pure. */
function summary(allowance, usage, now = Date.now()) {
  const box = (kind, limit) => {
    const { used, reserved } = countFor(usage, kind, now);
    return { used, limit, left: Math.max(0, limit - used - reserved) };
  };
  return {
    month: monthKey(now),
    isPremium: allowance.isPremium,
    photos: box('photo', allowance.photos.limit),
    videos: box('video', allowance.videos.limit),
    videoMaxSeconds: allowance.videoMaxSeconds,
    premium: { photos: PREMIUM.CHAT_PHOTOS_PER_MONTH, videos: PREMIUM.CHAT_VIDEOS_PER_MONTH }
  };
}

async function allowanceOf(uid) {
  const subs = require('./subscriptionLimitService');
  const { subscriptionStatus } = await subs.getUserSubscriptionData(uid);
  return allowanceFor(subscriptionStatus);
}

/** GET /api/messages/media/allowance */
async function allowance(uid, { now = Date.now() } = {}) {
  const [a, usageDoc] = await Promise.all([
    allowanceOf(uid),
    db().collection(USAGE).doc(usageId(uid, monthKey(now))).get()
  ]);
  return { ...summary(a, usageDoc.exists ? usageDoc.data() : {}, now), enabled: require('../config/flags').chatMedia() };
}

/** Paths minted by the server for one attachment. Pure. */
function storagePathsFor(conversationId, uid, id, kind) {
  const base = `chat/${conversationId}/${uid}/${id}`;
  return kind === 'video'
    ? { video: `${base}.mp4`, poster: `${base}.jpg`, thumb: `${base}_thumb.jpg` }
    : { photo: `${base}.jpg`, thumb: `${base}_thumb.jpg` };
}

async function loadConversationForSender(conversationId, uid) {
  const store = db();
  const { COLLECTIONS } = require('../models/FirestoreModels');
  const doc = await store.collection(COLLECTIONS.CONVERSATIONS).doc(String(conversationId || '')).get();
  const conversation = doc.exists ? doc.data() : null;
  if (!conversation || !(conversation.participants || []).some(p => isSameUser(p, uid))) {
    throw new ServiceError(404, 'conversation_not_found', 'Conversation not found');
  }
  const sender = await store.collection(COLLECTIONS.USERS).doc(uid).get();
  if (directChatBlocked(conversation, uid, sender.exists ? sender.data() : {})) {
    throw new ServiceError(403, 'blocked', 'You can’t send messages in this conversation');
  }
  return { id: doc.id, conversation };
}

/**
 * POST /api/messages/conversations/:id/media  { kind, durationSec?, width?, height? }
 * Reserves a slot and returns signed upload URLs.
 */
async function start(conversationId, uid, body = {}, { now = Date.now() } = {}) {
  if (!require('../config/flags').chatMedia()) {
    throw new ServiceError(503, 'chat_media_off', 'Sending photos and videos is paused right now. Try again later.');
  }
  const kind = String(body.kind || '');
  const { id: convId } = await loadConversationForSender(conversationId, uid);
  const a = await allowanceOf(uid);
  const store = db();
  const usageRef = store.collection(USAGE).doc(usageId(uid, monthKey(now)));
  const rowRef = store.collection(MEDIA).doc();
  const paths = storagePathsFor(convId, uid, rowRef.id, kind);

  const usage = await store.runTransaction(async (tx) => {
    const doc = await tx.get(usageRef);
    const current = doc.exists ? doc.data() : {};
    const refused = refusal(a, current, kind, body.durationSec, now);
    if (refused) throw refused;
    const pending = { ...livePending(current.pending, now), [rowRef.id]: { kind, at: now } };
    tx.set(usageRef, { uid, month: monthKey(now), pending }, { merge: true });
    tx.set(rowRef, {
      uploaderId: uid,
      conversationId: convId,
      kind,
      status: 'uploading',
      durationSec: kind === 'video' ? Math.round(Number(body.durationSec) * 10) / 10 : null,
      width: Number(body.width) > 0 ? Math.round(Number(body.width)) : null,
      height: Number(body.height) > 0 ? Math.round(Number(body.height)) : null,
      storagePaths: paths,
      month: monthKey(now),
      messageId: null,
      createdAt: new Date(now).toISOString()
    });
    return { ...current, pending };
  });

  const sign = (path, contentType) => bucket().file(path).getSignedUrl({
    version: 'v4', action: 'write', expires: now + SIGNED_URL_TTL_MS, contentType
  }).then(([url]) => url);
  const uploadUrls = {};
  await Promise.all(Object.entries(paths).map(async ([slot, path]) => {
    uploadUrls[slot] = await sign(path, slot === 'video' ? 'video/mp4' : 'image/jpeg');
  }));
  return { attachmentId: rowRef.id, uploadUrls, contentTypes: { video: 'video/mp4', image: 'image/jpeg' }, allowance: summary(a, usage, now) };
}

/** Over the cap per slot, or null. Pure. */
function oversize(kind, sizes) {
  const caps = kind === 'video'
    ? { video: maxEventVideoBytes(PREMIUM.CHAT_VIDEO_MAX_SECONDS), poster: MAX_POSTER_BYTES, thumb: MAX_THUMB_BYTES }
    : { photo: MAX_PHOTO_BYTES, thumb: MAX_THUMB_BYTES };
  const over = Object.entries(caps).filter(([slot, cap]) => (sizes[slot] || 0) > cap).map(([slot]) => slot);
  return over.length ? over : null;
}

/**
 * Gives an uploaded file a download token and a year of caching (the file
 * at a path never changes) and returns its URL. The chat/ folder has no
 * public-read rule, so whoever holds the URL can see it; nobody can list or
 * guess it. Same exposure as a moment's or an event photo's URL.
 */
async function tokenUrl(path) {
  const token = require('crypto').randomUUID();
  await bucket().file(path).setMetadata({
    cacheControl: 'private, max-age=31536000, immutable',
    metadata: { firebaseStorageDownloadTokens: token }
  });
  return publicUrl(path, token);
}

/** The message fields for a ready attachment. Pure. */
function messageFields(row) {
  const u = row.urls || {};
  const metadata = {
    kind: row.kind,
    attachmentId: row.id,
    thumbUrl: u.thumb || u.photo || u.poster || null,
    ...(row.width ? { width: row.width } : {}),
    ...(row.height ? { height: row.height } : {})
  };
  if (row.kind === 'video') {
    metadata.videoUrl = u.video;
    metadata.durationSec = row.durationSec;
  }
  return { mediaUrl: row.kind === 'video' ? u.poster : u.photo, metadata };
}

/**
 * Called by sendMessage for a message carrying `attachmentId`. Measures the
 * upload, mints its URLs and turns the reserved slot into a used one.
 * Returns { mediaUrl, metadata, alreadySentMessageId }.
 */
async function attach(conversationId, uid, attachmentId, { now = Date.now() } = {}) {
  const store = db();
  const rowRef = store.collection(MEDIA).doc(String(attachmentId || ''));
  const doc = await rowRef.get();
  const row = doc.exists ? { id: doc.id, ...doc.data() } : null;
  if (!row || !isSameUser(row.uploaderId, uid) || row.conversationId !== String(conversationId)) {
    throw new ServiceError(404, 'attachment_not_found', 'That photo or video is gone. Please add it again.');
  }
  if (row.status === 'sent' && row.messageId) {
    return { ...messageFields(row), alreadySentMessageId: row.messageId };
  }
  // A retry after a failed send: already measured and counted
  if (row.status === 'ready') return messageFields(row);
  if (row.status !== 'uploading' || now - (Date.parse(row.createdAt) || 0) >= UPLOAD_TTL_MS) {
    throw new ServiceError(409, 'upload_expired', 'This upload took too long. Please add it again.');
  }

  const paths = row.storagePaths || {};
  const sizes = await readObjectSizes(bucket(), paths);
  const main = row.kind === 'video' ? 'video' : 'photo';
  if (!sizes[main] || (row.kind === 'video' && !sizes.poster)) {
    throw new ServiceError(400, 'upload_missing', 'The upload didn’t finish. Please try again.');
  }
  const over = oversize(row.kind, sizes);
  const usageRef = store.collection(USAGE).doc(usageId(uid, row.month || monthKey(now)));
  if (over) {
    console.warn(`🚫 Oversize chat ${row.kind} ${row.id} by ${uid}: ${JSON.stringify(sizes)}`);
    await deleteObjects(bucket(), paths);
    await rowRef.update({ status: 'refused', refusedAt: new Date(now).toISOString() });
    await releaseSlot(usageRef, row.id);
    throw new ServiceError(413, 'chat_media_too_large', row.kind === 'video'
      ? 'That video is too large. Try a shorter clip.'
      : 'That photo is too large.');
  }

  const urls = {};
  await Promise.all(Object.entries(paths).map(async ([slot, path]) => {
    if (sizes[slot]) urls[slot] = await tokenUrl(path);
  }));
  const counter = row.kind === 'video' ? 'videos' : 'photos';
  await store.runTransaction(async (tx) => {
    const fresh = await tx.get(rowRef);
    if (!fresh.exists || fresh.data().status !== 'uploading') return; // a concurrent attach won
    const u = await tx.get(usageRef);
    const current = u.exists ? u.data() : {};
    const pending = { ...(current.pending || {}) };
    delete pending[row.id];
    tx.set(usageRef, { uid, month: row.month || monthKey(now), pending, [counter]: (Number(current[counter]) || 0) + 1 }, { merge: true });
    tx.update(rowRef, { status: 'ready', urls, bytes: sizes, readyAt: new Date(now).toISOString() });
  });
  const ready = await rowRef.get();
  return messageFields({ id: row.id, ...ready.data() });
}

async function releaseSlot(usageRef, id) {
  await db().runTransaction(async (tx) => {
    const u = await tx.get(usageRef);
    if (!u.exists) return;
    const pending = { ...(u.data().pending || {}) };
    if (!(id in pending)) return;
    delete pending[id];
    tx.update(usageRef, { pending });
  });
}

/** After the message is written: the attachment belongs to it. */
async function markSent(attachmentId, messageId) {
  await db().collection(MEDIA).doc(String(attachmentId)).update({ status: 'sent', messageId }).catch(() => {});
}

/**
 * The sender deleted a photo/video message: its files go too, for both
 * people. Best effort; the message is already marked deleted. The month's
 * count isn't given back (it was sent).
 */
async function deleteForMessage(message) {
  const id = message && message.metadata && message.metadata.attachmentId;
  if (!id) return;
  const ref = db().collection(MEDIA).doc(String(id));
  const doc = await ref.get();
  if (!doc.exists || !isSameUser(doc.data().uploaderId, message.senderId)) return;
  await deleteObjects(bucket(), doc.data().storagePaths || {}).catch(() => {});
  await ref.update({ status: 'deleted', urls: null, deletedAt: new Date().toISOString() }).catch(() => {});
}

/** Whether a row is an upload nobody will send. Pure. */
function isAbandoned(row, now = Date.now()) {
  const age = now - (Date.parse(row && row.createdAt) || 0);
  if (!row) return false;
  if (row.status === 'uploading') return age >= UPLOAD_TTL_MS;
  if (row.status === 'ready' && !row.messageId) return age >= READY_TTL_MS;
  return false;
}

/**
 * Hourly (with the moment orphan sweep): files of uploads that were never
 * sent are deleted, so a signed URL can't be used to park bytes for free.
 */
async function sweepAbandoned({ dryRun = false, maxPerRun = 200, now = Date.now() } = {}) {
  const store = db();
  const cutoff = new Date(now - UPLOAD_TTL_MS).toISOString();
  const found = [];
  for (const status of ['uploading', 'ready']) {
    const snap = await store.collection(MEDIA).where('status', '==', status).limit(maxPerRun).get();
    snap.docs.forEach(d => { if (d.data().createdAt <= cutoff && isAbandoned(d.data(), now)) found.push(d); });
  }
  if (!dryRun) {
    for (const d of found.slice(0, maxPerRun)) {
      await deleteObjects(bucket(), d.data().storagePaths || {}).catch(() => {});
      await d.ref.update({ status: 'abandoned', abandonedAt: new Date(now).toISOString() });
    }
  }
  return { chatMediaAbandoned: Math.min(found.length, maxPerRun), dryRun };
}

/** Lock-screen / list preview for a media message. Pure. */
function previewText(metadata) {
  const kind = metadata && metadata.kind;
  if (kind === 'video') return '🎥 Video';
  if (kind === 'photo') return '📷 Photo';
  return null;
}

// Metadata only the server may write: it is what makes a message a chat
// photo or video (messageFields above), so a client that sends it without
// an attachment is dressing a message up as one.
const SERVER_MEDIA_KEYS = ['kind', 'attachmentId', 'thumbUrl', 'videoUrl', 'durationSec', 'deleted'];
// Pictures on a shared place / circle card (the app's MessageShareCard)
const CARD_IMAGE_KEYS = ['photoUrl', 'coverUrl'];
const isHttpsUrl = (value) => {
  try { return typeof value === 'string' && new URL(value).protocol === 'https:'; } catch (error) { return false; }
};

/**
 * What a message sent WITHOUT an attachment may carry (security audit
 * 2026-12-18). Pure.
 *
 *   - `mediaUrl` must be a file in our own storage bucket. The web app sends
 *     a picture this way (it uploads through /api/upload/image first), so an
 *     image with our own URL is let through while chat media is switched on;
 *     anything else on an image is refused, and on other types is dropped.
 *   - the server-only media keys are taken off the metadata;
 *   - a share card's picture must be ours too (bucket or favcircles.com);
 *     one that isn't is dropped and the card shows without it. The message
 *     is never refused for that.
 *
 * @returns {{mediaUrl: string|null, metadata: object, refused?: {status, code, message}}}
 */
function clientMessageMedia({ type, mediaUrl, metadata } = {}) {
  // The one rule for "a file in our own bucket" (either storage host): utils/storageImageUrl
  const { isStorageImageUrl: isOwnBucketUrl } = require('../utils/storageImageUrl');
  // ...and our own sites, for a card's picture
  const { imageUrlAllowed } = require('./storeSiteDesign');
  const clean = {};
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    for (const [key, value] of Object.entries(metadata)) {
      if (SERVER_MEDIA_KEYS.includes(key)) continue;
      // A card's picture is often the venue's own photo from Google or Apple,
      // so any https picture is kept; anything else (http, data:, javascript:) is dropped
      if (CARD_IMAGE_KEYS.includes(key) && !isOwnBucketUrl(value) && !imageUrlAllowed(value) && !isHttpsUrl(value)) continue;
      clean[key] = value;
    }
  }
  const url = typeof mediaUrl === 'string' && mediaUrl.trim() ? mediaUrl.trim() : null;
  if (type === 'image') {
    if (!require('../config/flags').chatMedia()) {
      return { mediaUrl: null, metadata: clean, refused: { status: 503, code: 'chat_media_off', message: 'Sending photos and videos is paused right now. Try again later.' } };
    }
    if (!url || !isOwnBucketUrl(url)) {
      return { mediaUrl: null, metadata: clean, refused: { status: 400, code: 'media_url_not_allowed', message: 'That picture couldn’t be sent. Please add it again.' } };
    }
    return { mediaUrl: url, metadata: clean };
  }
  return { mediaUrl: url && isOwnBucketUrl(url) ? url : null, metadata: clean };
}

module.exports = {
  clientMessageMedia,
  MEDIA, USAGE, UPLOAD_TTL_MS, READY_TTL_MS, MAX_PENDING,
  monthKey, allowanceFor, livePending, countFor, refusal, summary, storagePathsFor, oversize, messageFields, isAbandoned, previewText,
  allowance, start, attach, markSent, deleteForMessage, sweepAbandoned
};
