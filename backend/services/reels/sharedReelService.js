// backend/services/reels/sharedReelService.js — reels people share into
// FavCircles from Instagram, TikTok and YouTube (Wes, 2026-12-19: "the reel
// shares would go into the reels section of FavCircles and would be shared
// with that user's network and show shared by user"; "Followers see them by
// default but allow user to select. No push notification").
//
// One record per reel (sharedReels/{key}, key = `${platform}_${id}`) and one
// per person who shared it (sharedReelShares/{key}_{uid}: their note and
// audience). Two people sharing the same reel make one item with both names;
// sharing it again only updates your note and audience. A share is seen by
// the sharer's network under the same rules as a Moment (momentFeedService
// viewerNetwork + visibility.canViewAtTier), blocks both ways, hidden test
// accounts only by themselves. No pushes, no Activity rows, no coins.
//
// Instagram and YouTube reels play inside the app (their official embeds);
// TikTok's embed only offers its own app, so a TikTok is a cover card that
// opens TikTok. The cover is copied into our storage when shared: Instagram's
// and TikTok's image links expire after a few days.
const { getFirestore } = require('../../config/firebase');
const { COLLECTIONS } = require('../../models/FirestoreModels');
const { ServiceError } = require('../../utils/serviceError');
const { canViewAtTier } = require('../visibility');
const { isHiddenAccount } = require('../hiddenAccounts');

const REELS = 'sharedReels';
const SHARES = 'sharedReelShares';
const VISIBILITIES = ['public', 'followers', 'myNetwork', 'innerCircle', 'private'];
const DEFAULT_VISIBILITY = 'followers';
const NOTE_MAX = 280;
const HIDE_AT_REPORTS = 3;
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const db = () => getFirestore();

// MARK: - Links

/**
 * A pasted or shared link (or text holding one) → { platform, id, url, key },
 * or null when it isn't a reel we know. Pure (tested).
 * Instagram: /reel/<code>, /reels/<code>, /p/<code>, /tv/<code>, with or
 * without a /<username>/ in front. TikTok: /@user/video/<id> (short links
 * vm.tiktok.com/… and tiktok.com/t/… come back { platform: 'tiktok', short: true }).
 * YouTube: /shorts/<id>, watch?v=<id>, youtu.be/<id>.
 */
function parseReelUrl(text) {
  const match = String(text || '').match(/https?:\/\/[^\s"'<>]+/i);
  if (!match) return null;
  let u;
  try { u = new URL(match[0]); } catch (e) { return null; }
  const host = u.hostname.toLowerCase().replace(/^www\.|^m\./, '');
  const path = u.pathname;
  if (host === 'instagram.com') {
    const m = path.match(/^\/(?:[A-Za-z0-9._]+\/)?(?:reels?|p|tv)\/([A-Za-z0-9_-]{5,40})/);
    if (!m) return null;
    return { platform: 'instagram', id: m[1], url: `https://www.instagram.com/reel/${m[1]}/`, key: `instagram_${m[1]}` };
  }
  if (host === 'tiktok.com' || host === 'vm.tiktok.com' || host === 'vt.tiktok.com') {
    const m = path.match(/\/video\/(\d{8,25})/);
    if (m) {
      const user = (path.match(/^\/@([A-Za-z0-9._]+)/) || [])[1];
      return { platform: 'tiktok', id: m[1], url: `https://www.tiktok.com/${user ? `@${user}` : '@'}/video/${m[1]}`, key: `tiktok_${m[1]}` };
    }
    if (host !== 'tiktok.com' || /^\/t\//.test(path)) return { platform: 'tiktok', short: true, url: u.toString() };
    return null;
  }
  if (host === 'youtube.com' || host === 'youtu.be') {
    const id = host === 'youtu.be' ? path.slice(1).split('/')[0]
      : (path.match(/^\/shorts\/([A-Za-z0-9_-]{11})/) || [])[1] || u.searchParams.get('v');
    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
    return { platform: 'youtube', id, url: `https://www.youtube.com/shorts/${id}`, key: `youtube_${id}` };
  }
  return null;
}

/** TikTok short links: follow the redirect (TikTok hosts only) to the full link. */
async function resolveShortLink(parsed, { fetchImpl = fetch } = {}) {
  if (!parsed || !parsed.short) return parsed;
  let url = parsed.url;
  for (let i = 0; i < 3; i++) {
    const res = await fetchImpl(url, { method: 'GET', redirect: 'manual', headers: { 'User-Agent': UA } });
    const next = res.headers.get('location');
    if (!next) break;
    const absolute = new URL(next, url).toString();
    if (!/^https:\/\/([a-z0-9-]+\.)?tiktok\.com\//i.test(absolute)) break;
    const full = parseReelUrl(absolute);
    if (full && !full.short) return full;
    url = absolute;
  }
  return null;
}

// MARK: - What the reel is

const decode = (s) => String(s || '')
  .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));
const meta = (html, prop) => {
  const m = html.match(new RegExp(`<meta[^>]+(?:property|name)="${prop}"[^>]+content="([^"]*)"`, 'i'));
  return m ? decode(m[1]) : null;
};
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** An Instagram reel page's tags → { title, author, coverUrl }, or null when the page hid them. Pure (tested). */
function instagramMetaFromHtml(html) {
  const image = meta(html, 'og:image');
  const title = meta(html, 'og:title');
  if (!image || !title) return null;
  const pageUrl = meta(html, 'og:url') || '';
  const user = (pageUrl.match(/instagram\.com\/([A-Za-z0-9._]+)\/(?:reel|p|tv)\//) || [])[1];
  const name = (title.match(/^(.*?) on Instagram/) || [])[1];
  const caption = (title.match(/on Instagram: "([\s\S]*)"?$/) || [])[1];
  return { title: clip((caption || '').replace(/"$/, ''), 300), author: user ? `@${user}` : (name || 'Instagram'), coverUrl: image };
}

/** Title, account and cover for a parsed reel, from each platform's public page or oEmbed. */
async function fetchReelMeta(parsed, { fetchImpl = fetch } = {}) {
  try {
    if (parsed.platform === 'instagram') {
      const res = await fetchImpl(parsed.url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en' } });
      return res.ok ? instagramMetaFromHtml(await res.text()) : null;
    }
    const endpoint = parsed.platform === 'tiktok'
      ? `https://www.tiktok.com/oembed?url=${encodeURIComponent(parsed.url)}`
      : `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(parsed.url)}`;
    const res = await fetchImpl(endpoint, { headers: { 'User-Agent': UA } });
    if (!res.ok) return null;
    const j = await res.json();
    const handle = j.author_unique_id ? `@${j.author_unique_id}` : j.author_name;
    return { title: clip(j.title, 300), author: handle || null, coverUrl: j.thumbnail_url || null };
  } catch (error) {
    return null;
  }
}

/** Cover images we copy: only the platforms' own image hosts. Pure (tested). */
const isCoverHost = (url) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)(cdninstagram\.com|fbcdn\.net|tiktokcdn(-us|-eu)?\.com|ibyteimg\.com|ytimg\.com)$/i.test(u.hostname);
  } catch (e) { return false; }
};

// MARK: - Sharing

const cleanVisibility = (v) => (VISIBILITIES.includes(v) ? v : DEFAULT_VISIBILITY);
const cleanNote = (n) => clip(n, NOTE_MAX);

async function parseOrRefuse(url, deps) {
  const parsed = await resolveShortLink(parseReelUrl(url), deps).catch(() => null);
  if (!parsed) throw new ServiceError(400, 'not_a_reel', "That link isn't an Instagram, TikTok or YouTube reel.");
  return parsed;
}

/**
 * The share card: what the reel is, whether it plays here, and your earlier
 * share of it if any. `clientMeta` (read by the phone) fills in when the
 * server can't read the page.
 */
async function previewReel(userId, { url, clientMeta } = {}, deps = {}) {
  const parsed = await parseOrRefuse(url, deps);
  const [stored, mine] = await Promise.all([
    db().collection(REELS).doc(parsed.key).get(),
    db().collection(SHARES).doc(`${parsed.key}_${userId}`).get()
  ]);
  const known = stored.exists ? stored.data() : null;
  const fetched = known ? null : (await fetchReelMeta(parsed, deps)) || pickClientMeta(clientMeta);
  const info = known || fetched || {};
  const share = mine.exists && !mine.data().deletedAt ? mine.data() : null;
  return {
    reel: {
      key: parsed.key, platform: parsed.platform, url: parsed.url, title: info.title || null,
      author: info.author || null, coverUrl: info.coverUrl || null, playsHere: parsed.platform !== 'tiktok'
    },
    yourShare: share ? { visibility: share.visibility, note: share.note || '' } : null,
    visibilities: VISIBILITIES, defaultVisibility: DEFAULT_VISIBILITY
  };
}

function pickClientMeta(m) {
  if (!m || typeof m !== 'object') return null;
  const coverUrl = typeof m.coverUrl === 'string' && isCoverHost(m.coverUrl) ? m.coverUrl : null;
  const title = clip(m.title, 300);
  if (!title && !coverUrl) return null;
  return { title, author: clip(m.author, 80) || null, coverUrl };
}

/** Share a reel to your network (or update your note and audience). */
async function shareReel(userId, { url, note, visibility, clientMeta } = {}, deps = {}) {
  const parsed = await parseOrRefuse(url, deps);
  const now = new Date().toISOString();
  const reelRef = db().collection(REELS).doc(parsed.key);
  const shareRef = db().collection(SHARES).doc(`${parsed.key}_${userId}`);
  const existing = await reelRef.get();
  if (!existing.exists) {
    const info = (await fetchReelMeta(parsed, deps)) || pickClientMeta(clientMeta) || {};
    let coverUrl = null;
    if (info.coverUrl && isCoverHost(info.coverUrl)) {
      const copy = deps.copyCover || ((u) => require('../storage').downloadAndUploadImage(u));
      coverUrl = await copy(info.coverUrl).catch(() => null);
    }
    await reelRef.set({
      key: parsed.key, platform: parsed.platform, externalId: parsed.id, url: parsed.url,
      title: info.title || null, author: info.author || null, coverUrl,
      status: 'active', reportCount: 0, firstSharedBy: userId, createdAt: now, updatedAt: now
    }, { merge: true });
  } else if (existing.data().status === 'removed') {
    throw new ServiceError(403, 'reel_removed', "This reel can't be shared on FavCircles.");
  }
  const prior = await shareRef.get();
  const fresh = !prior.exists || !!prior.data().deletedAt;
  await shareRef.set({
    reelKey: parsed.key, userId, note: cleanNote(note), visibility: cleanVisibility(visibility),
    sharedAt: fresh ? now : prior.data().sharedAt, updatedAt: now, deletedAt: null
  }, { merge: true });
  return { key: parsed.key, platform: parsed.platform, updated: !fresh };
}

/** Take back your share (the reel stays for anyone else who shared it). */
// A reel key from a request (`instagram_<id>`, or the feed's `s:` form);
// anything else is refused before it can reach a document path.
const REEL_KEY = /^(instagram|tiktok|youtube)_[A-Za-z0-9_-]{1,64}$/;
function cleanKey(raw) {
  const key = String(raw || '').replace(/^s:/, '');
  if (!REEL_KEY.test(key)) throw new ServiceError(400, 'bad_reel', "That reel isn't valid.");
  return key;
}

async function removeShare(userId, rawKey) {
  const key = cleanKey(rawKey);
  const ref = db().collection(SHARES).doc(`${key}_${userId}`);
  const doc = await ref.get();
  if (!doc.exists || doc.data().deletedAt) throw new ServiceError(404, 'not_shared', "You haven't shared this reel.");
  await ref.update({ deletedAt: new Date().toISOString() });
  return { removed: true };
}

/** "Hide this": gone from your reels for good (kept on your reel profile). */
async function hideReel(userId, rawKey) {
  const key = cleanKey(rawKey);
  await db().collection('reelProfiles').doc(userId).set({ hiddenShared: { [key]: new Date().toISOString() } }, { merge: true });
  return { hidden: true };
}

/** Report: counted once per person; enough reports take it out of every feed and tell the admin. */
async function reportReel(userId, rawKey, reason, deps = {}) {
  const key = cleanKey(rawKey);
  const reelRef = db().collection(REELS).doc(key);
  const reportRef = reelRef.collection('reports').doc(userId);
  let hiddenNow = false;
  let count = 0;
  let reel = null;
  await db().runTransaction(async (tx) => {
    const [reelSnap, mine] = await Promise.all([tx.get(reelRef), tx.get(reportRef)]);
    if (!reelSnap.exists) throw new ServiceError(404, 'not_found', 'Reel not found.');
    if (mine.exists) return;
    reel = reelSnap;
    count = (reel.data().reportCount || 0) + 1;
    hiddenNow = count >= HIDE_AT_REPORTS && reel.data().status === 'active';
    tx.set(reportRef, { reason: clip(reason, 200) || null, at: new Date().toISOString() });
    tx.update(reelRef, { reportCount: count, ...(hiddenNow ? { status: 'under_review' } : {}) });
  });
  await hideReel(userId, key);
  // Every new report reaches the admin (the app says "We'll take a look");
  // the alert de-dupes per reel. Three hide it from everyone meanwhile.
  if (reel) {
    const alertAdmin = deps.alertAdmin || require('../adminAlerts').alertAdmin;
    const what = [reel.data().platform, reel.data().author, reel.data().url].filter(Boolean).join(' · ');
    Promise.resolve(alertAdmin({
      key: `shared-reel-${key}${hiddenNow ? '-hidden' : ''}`,
      title: hiddenNow ? 'A shared reel is hidden after reports' : 'A shared reel was reported',
      body: hiddenNow
        ? `${what} reached ${HIDE_AT_REPORTS} reports and is hidden until you look at it.`
        : `${what}: report ${count}${reason ? ` (${clip(reason, 120)})` : ''}. Three hide it from everyone.`
    })).catch(() => {});
  }
  return { reported: true };
}

// MARK: - What a viewer sees

/**
 * Reels the viewer's network shared that the viewer may see, newest first:
 * [{ key, platform, url, externalId, title, author, coverUrl, sharers[{id,name,
 * profilePicture}], note, noteBy, sharedAt, mine }]. `includeOwn` keeps
 * reels only the viewer shared (their own list, the weekly page).
 */
async function networkSharedReels(userId, { sinceDays = 30, limit = 60, includeOwn = false, deps = {} } = {}) {
  const { viewerNetwork } = require('../momentFeedService');
  const { graphIds, viewerCtx, excluded } = await (deps.viewerNetwork || viewerNetwork)(userId);
  const since = new Date(Date.now() - sinceDays * 86400000).toISOString();
  const ids = graphIds.filter((id) => !excluded.has(id));
  const batches = [];
  for (let i = 0; i < ids.length; i += 30) batches.push(ids.slice(i, i + 30));
  const snaps = await Promise.all(batches.map((batch) => db().collection(SHARES)
    .where('userId', 'in', batch).where('sharedAt', '>=', since).orderBy('sharedAt', 'desc').limit(200).get()));
  const shares = snaps.flatMap((s) => s.docs.map((d) => d.data()))
    .filter((s) => !s.deletedAt && canViewAtTier(s.userId, s.visibility || DEFAULT_VISIBILITY, userId, viewerCtx, s.audienceListId || null));
  if (!shares.length) return [];

  const profile = await db().collection('reelProfiles').doc(userId).get();
  const hiddenShared = (profile.exists && profile.data().hiddenShared) || {};
  const hiddenInFeed = (profile.exists && profile.data().hidden) || {};
  const keys = [...new Set(shares.map((s) => s.reelKey))].filter((k) => !hiddenShared[k] && !hiddenInFeed[`s:${k}`]);
  const sharerIds = [...new Set(shares.map((s) => s.userId))];
  const [reelDocs, userDocs] = await Promise.all([
    keys.length ? db().getAll(...keys.map((k) => db().collection(REELS).doc(k))) : [],
    db().getAll(...sharerIds.map((id) => db().collection(COLLECTIONS.USERS).doc(id)))
  ]);
  const users = new Map();
  userDocs.forEach((d) => {
    if (!d.exists) return;
    const u = d.data();
    if (d.id !== userId && isHiddenAccount(u)) return;
    users.set(d.id, { id: d.id, name: u.displayName || u.username || 'Someone', profilePicture: u.profilePicture || null });
  });
  const reels = new Map(reelDocs.filter((d) => d.exists && d.data().status === 'active').map((d) => [d.id, d.data()]));

  const byKey = new Map();
  for (const s of shares) {
    const reel = reels.get(s.reelKey);
    const who = users.get(s.userId);
    if (!reel || !who) continue;
    const item = byKey.get(s.reelKey) || {
      key: s.reelKey, platform: reel.platform, url: reel.url, externalId: reel.externalId, title: reel.title,
      author: reel.author, coverUrl: reel.coverUrl, playsHere: reel.platform !== 'tiktok', sharers: [], note: null, noteBy: null, sharedAt: s.sharedAt, mine: false
    };
    if (!item.sharers.some((x) => x.id === who.id)) item.sharers.push(who);
    if (s.userId === userId) item.mine = true;
    if (s.note && !item.note) { item.note = s.note; item.noteBy = who.name; }
    if (s.sharedAt > item.sharedAt) item.sharedAt = s.sharedAt;
    byKey.set(s.reelKey, item);
  }
  return [...byKey.values()]
    .filter((i) => includeOwn || i.sharers.some((x) => x.id !== userId))
    .map((i) => ({ ...i, sharers: [...i.sharers.filter((x) => x.id !== userId), ...i.sharers.filter((x) => x.id === userId)] }))
    .sort((a, b) => String(b.sharedAt).localeCompare(String(a.sharedAt)))
    .slice(0, limit);
}

// MARK: - Account deletion and merge

async function deleteUserShares(uid) {
  const snap = await db().collection(SHARES).where('userId', '==', uid).get();
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db().batch();
    snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  return snap.size;
}

async function mergeUserShares(secondaryId, primaryId) {
  const snap = await db().collection(SHARES).where('userId', '==', secondaryId).get();
  for (const d of snap.docs) {
    const s = d.data();
    const target = db().collection(SHARES).doc(`${s.reelKey}_${primaryId}`);
    const t = await target.get();
    if (!t.exists) await target.set({ ...s, userId: primaryId });
    await d.ref.delete();
  }
  return snap.size;
}

module.exports = {
  REELS, SHARES, VISIBILITIES, DEFAULT_VISIBILITY,
  parseReelUrl, resolveShortLink, instagramMetaFromHtml, fetchReelMeta, isCoverHost,
  previewReel, shareReel, removeShare, hideReel, reportReel, networkSharedReels,
  deleteUserShares, mergeUserShares
};
