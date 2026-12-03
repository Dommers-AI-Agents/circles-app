// backend/services/publicSpotPhoto.js — a free public photo for a dropped pin.
//
// A spot tapped on the map and named (a fishing hole, a trailhead) has no
// Google or Apple listing, so nothing brings a photo with it. When its saver
// adds none, this takes the lead photo of the nearest natural place on
// Wikipedia (the lake, river, forest or mountain the pin is on or by), when
// its Wikimedia Commons license allows reuse (free APIs, no per-request
// cost), and puts it on the venue,
// credited to its photographer and license (Wes, 2026-12-03: "ask the user to
// include a photo of the place (optional) or use a public photo you can find
// and flag me to review the place"). The admin sees it in the review row.
const { getFirestore } = require('../config/firebase');
const { GLOBAL_COLLECTIONS, createAttributedPhoto } = require('../models/GlobalPlace');
const { newId } = require('../utils/ids');

const API = 'https://commons.wikimedia.org/w/api.php';
const USER_AGENT = 'FavCircles/1.0 (https://favcircles.com)';
// Licenses that allow reuse with a credit line (or none)
const LICENSES = [/^public domain$/i, /^pd/i, /^cc0/i, /^cc by(-sa)? \d/i];

const stripTags = (html) => String(html || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

/** The usable photo in a Commons imageinfo reply (JPEG, wide enough, reusable license). Pure. */
function pickPhoto(reply) {
  const pages = Object.values((reply && reply.query && reply.query.pages) || {});
  const usable = pages.map((p) => {
    const info = (p.imageinfo || [])[0];
    if (!info || info.mime !== 'image/jpeg' || !info.thumburl) return null;
    if ((info.width || 0) < 800 || (info.height || 0) > (info.width || 0) * 1.6) return null;
    const meta = info.extmetadata || {};
    const license = stripTags(meta.LicenseShortName && meta.LicenseShortName.value);
    if (!LICENSES.some((re) => re.test(license))) return null;
    const artist = stripTags(meta.Artist && meta.Artist.value).slice(0, 60);
    return {
      url: info.thumburl,
      pageUrl: info.descriptionurl || null,
      credit: [artist, license, 'Wikimedia Commons'].filter(Boolean).join(' · ')
    };
  }).filter(Boolean);
  return usable[0] || null;
}

const WIKI = 'https://en.wikipedia.org/w/api.php';
// Wikipedia GeoData types of natural places a pin is likely to be in or on
const NATURE_TYPES = new Set(['waterbody', 'river', 'forest', 'mountain', 'isle', 'glacier', 'pass']);

async function getJson(url, params, fetchImpl) {
  const res = await fetchImpl(`${url}?${new URLSearchParams({ format: 'json', ...params })}`, { headers: { 'User-Agent': USER_AGENT } });
  return res.ok ? res.json() : null;
}

/**
 * The lead photo of the nearest natural place (a lake, river, forest,
 * mountain) within `radius` metres, when its license allows reuse; or null.
 * Lake Norman's own photo for a fishing hole on Lake Norman, not whatever
 * street someone photographed nearby.
 */
async function findNearbyPhoto(lat, lng, { radius = 10000, fetchImpl = fetch } = {}) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const geo = await getJson(WIKI, {
    action: 'query', list: 'geosearch', gscoord: `${lat}|${lng}`, gsradius: String(Math.min(10000, radius)),
    gslimit: '50', gsprop: 'type'
  }, fetchImpl);
  const places = ((geo && geo.query && geo.query.geosearch) || []).filter((g) => NATURE_TYPES.has(g.type));
  for (const place of places.slice(0, 3)) {
    const page = await getJson(WIKI, { action: 'query', prop: 'pageimages', piprop: 'name', titles: place.title }, fetchImpl);
    const file = Object.values((page && page.query && page.query.pages) || {}).map((p) => p.pageimage).find(Boolean);
    if (!file) continue;
    const info = await getJson(API, {
      action: 'query', titles: `File:${file}`, prop: 'imageinfo', iiprop: 'url|extmetadata|size|mime', iiurlwidth: '1280'
    }, fetchImpl);
    const photo = pickPhoto(info);
    if (photo) return { ...photo, placeName: place.title, dist: place.dist };
  }
  return null;
}

/**
 * Give a dropped pin's venue a public photo when neither it nor the save has
 * one. Never throws; returns the photo it added, or null.
 */
async function attachPublicPhoto(venueId, save, deps = {}) {
  try {
    if (Array.isArray(save.photos) && save.photos.length) return null;
    const coords = save.location && save.location.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) return null;
    const db = deps.db || getFirestore();
    const ref = db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(String(venueId));
    const venue = await ref.get();
    if (!venue.exists || (Array.isArray(venue.data().photos) && venue.data().photos.length)) return null;
    const found = await (deps.findNearbyPhoto || findNearbyPhoto)(Number(coords[1]), Number(coords[0]));
    if (!found) return null;
    const photo = {
      ...createAttributedPhoto({ id: newId(), url: found.url, uploadedBy: null, uploadedByName: found.credit, source: 'wikimedia_commons' }),
      sourcePageUrl: found.pageUrl
    };
    await ref.update({ photos: [photo], publicPhotoAddedAt: new Date().toISOString() });
    return photo;
  } catch (error) {
    console.error(`[public-spot-photo] ${venueId}: ${error.message}`);
    return null;
  }
}

module.exports = { pickPhoto, findNearbyPhoto, attachPublicPhoto };
