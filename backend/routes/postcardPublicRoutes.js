// backend/routes/postcardPublicRoutes.js
//
// The public, unauthenticated postcard pages: the image proxy, the QR for
// the back of a mailed card, and the share page. Mounted at the app root
// (no /api) so favcircles.com/postcard/<token> can point straight here.
const express = require('express');
const QRCode = require('qrcode');
const postcardShareService = require('../services/postcardShareService');
const { renderNotFound, renderPostcard } = require('../views/postcardPage');
const { parseStorageImageUrl } = require('../utils/storageImageUrl');
const { RELAYED_IMAGE_TYPES, relayedImageType } = require('../utils/imageSniff');

const router = express.Router();

// The postcard image, served from our own host so it can be saved with a
// real filename (the storage URL is a token soup). `download` forces the
// save dialog; `image` shows it inline (the lightbox).
//
// This relays a stored address from OUR origin, so (security review
// 2026-12-18): only a file in our own bucket is fetched (the address is
// checked again here: a share made before the check was strict may hold
// anything), a redirect is followed only to another file in our bucket,
// only a real picture is relayed, as the type its bytes show, and the
// answer can never run as a page (nosniff, a sandboxed CSP).
const MAX_HOPS = 3;
const MAX_BYTES = 25 * 1024 * 1024;

/** Fetches a picture from our bucket: { bytes, declared } or { status } when it can't be relayed. */
async function fetchOwnImage(imageUrl, { fetchImpl = fetch } = {}) {
  let target = parseStorageImageUrl(imageUrl);
  for (let hop = 0; target && hop <= MAX_HOPS; hop += 1) {
    const upstream = await fetchImpl(target.href, { redirect: 'manual' });
    if (upstream.status >= 300 && upstream.status < 400) {
      const location = upstream.headers.get('location');
      let next = null;
      try { next = location ? new URL(location, target.href).href : null; } catch (e) { next = null; }
      target = next ? parseStorageImageUrl(next) : null;
      continue;
    }
    if (!upstream.ok) return { status: 502 };
    if (Number(upstream.headers.get('content-length') || 0) > MAX_BYTES) return { status: 502 };
    const bytes = Buffer.from(await upstream.arrayBuffer());
    if (bytes.length > MAX_BYTES) return { status: 502 };
    return { bytes, declared: upstream.headers.get('content-type') };
  }
  // Not ours, or a redirect that left our bucket (or never ended)
  return { status: target ? 502 : 404 };
}

const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/gif': 'gif' };

router.get('/postcard/:token/:mode(image|download)', async (req, res) => {
  // Whatever is answered here is data, never a page
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
  try {
    const share = await postcardShareService.get(req.params.token);
    if (!share) return res.status(404).end();
    const fetched = await fetchOwnImage(share.imageUrl);
    if (!fetched.bytes) return res.status(fetched.status).end();
    const type = relayedImageType(fetched.bytes, fetched.declared);
    if (!type || !RELAYED_IMAGE_TYPES.includes(type)) return res.status(415).end();
    const slug = (share.placeName || 'favcircles').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'favcircles';
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    if (req.params.mode === 'download') {
      res.setHeader('Content-Disposition', `attachment; filename="postcard-${slug}.${EXTENSIONS[type]}"`);
    }
    return res.send(fetched.bytes);
  } catch (e) {
    console.error('postcard image proxy failed:', e.message);
    return res.status(502).end();
  }
});

// The QR printed on the back of a mailed postcard, pointing at that card's
// public page. Served as a URL rather than an inline data URI because Lob
// caps the HTML it renders at roughly 10k characters.
router.get('/postcard/:token/qr.png', async (req, res) => {
  try {
    const share = await postcardShareService.get(req.params.token);
    if (!share) return res.status(404).end();
    // With app links on, a claimed /app/ URL: opens the card in the app when
    // it's installed, the same page otherwise.
    const png = await QRCode.toBuffer(
      postcardShareService.qrTarget(req.params.token),
      { type: 'png', width: 600, margin: 1, errorCorrectionLevel: 'M' }
    );
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(png);
  } catch (e) {
    console.error('postcard qr failed:', e.message);
    return res.status(502).end();
  }
});

// Public postcard page (Widgets tab → Postcard → "Share by text or email").
// /postcard/<token> is not a universal link: a non-user opens it in the
// browser, sees the card, and gets the pitch underneath. /app/postcard/<token>
// (the printed QR, once POSTCARD_APP_LINKS is on) IS claimed — it opens the
// app when installed and renders this same page when not.
router.get(['/postcard/:token', '/app/postcard/:token'], async (req, res) => {
  let share = null;
  try {
    share = await postcardShareService.get(req.params.token);
  } catch (e) {
    console.error('postcard page lookup failed:', e.message);
  }
  if (!share) return res.status(404).send(renderNotFound());
  res.send(renderPostcard(share, {
    appLinks: postcardShareService.appLinksEnabled(),
    appLinkUrl: postcardShareService.appLinkUrl(share.token)
  }));
});

module.exports = router;
module.exports.fetchOwnImage = fetchOwnImage;
