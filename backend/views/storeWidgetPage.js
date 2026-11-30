// backend/views/storeWidgetPage.js
//
// The install page behind a store widget's link
// (api.favcircles.com/app/widget/store-<slug>, AASA /app/*). With FavCircles
// installed the Universal Link opens the widget and this page is never seen;
// everyone else gets the store's cover, name and tagline and four steps to
// put the store on their app icon.
//
// No fc-store-url on purpose: landing.js would bounce to the App Store after
// 1.5 s, before anyone reads the steps or taps "Get FavCircles" — and that
// tap is what leaves `favcircles-widget:<id>` on the clipboard for the app's
// first launch (the deferred link).
const { escapeHtml: esc } = require('../utils/text');
const { APP_STORE_URL } = require('../config/rewardConfig');

const ACCENT_RE = /^#[0-9A-Fa-f]{6}$/;

/** Dark text on a light accent, white on a dark one (WCAG relative luminance). */
const textOn = (hex) => {
  const channel = (i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return luminance > 0.45 ? '#111111' : '#FFFFFF';
};

const httpsOnly = (url) => {
  try { return new URL(url).protocol === 'https:' ? url : null; } catch (e) { return null; }
};

/**
 * @param {object} store { widgetId, title, subtitle, accentHex, coverUrl }
 */
function renderStoreWidgetPage(store) {
  const accent = ACCENT_RE.test(store.accentHex || '') ? store.accentHex : '#1F6FEB';
  const ink = textOn(accent);
  const name = esc(store.title);
  const tagline = esc(store.subtitle);
  const id = esc(store.widgetId);
  const cover = httpsOnly(store.coverUrl) ? esc(store.coverUrl) : null;
  const url = `https://api.favcircles.com/app/widget/${id}`;
  const steps = [
    '<strong>Get FavCircles</strong> free from the App Store.',
    `Open FavCircles and sign in: <strong>${name}</strong> is added to your Widgets tab. (If it isn&#8217;t, open this link again.)`,
    '<strong>Tap the pin</strong> to put it on the FavCircles app icon.',
    `<strong>Press and hold</strong> the FavCircles icon and tap <strong>${name}</strong>.`
  ];
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name} on FavCircles</title>
<meta property="og:title" content="${name} on FavCircles">
<meta property="og:description" content="${tagline}">
<meta property="og:site_name" content="FavCircles">
<meta property="og:type" content="website">
${cover ? `<meta property="og:image" content="${cover}">` : ''}
<meta property="og:url" content="${url}">
<meta name="fc-app-link" content="circles://widget/${id}">
</head>
<body style="font-family:-apple-system,Helvetica,Arial,sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;background:${accent};color:${ink};padding:24px;box-sizing:border-box">
<div style="max-width:420px;width:100%;text-align:center">
${cover ? `<img src="${cover}" alt="" style="width:100%;max-height:220px;border-radius:18px;object-fit:cover;margin-bottom:18px">` : '<div style="font-size:64px;line-height:1;margin-bottom:16px">&#127978;</div>'}
<h1 style="margin:0 0 6px">${name}</h1>
<p style="margin:0 0 22px;opacity:.9">${tagline}</p>
<ol style="text-align:left;margin:0 0 24px;padding:16px 16px 16px 36px;background:rgba(255,255,255,.16);border-radius:14px;line-height:1.45">
${steps.map((step) => `<li style="margin:0 0 8px">${step}</li>`).join('\n')}
</ol>
<a id="get-app" href="${APP_STORE_URL}" data-clipboard="favcircles-widget:${id}" style="background:${ink};color:${accent};padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block">Get FavCircles</a>
<p style="margin:18px 0 0;font-size:14px;opacity:.85">Already have FavCircles? Open this link on your iPhone and it opens right in the app.</p>
</div>
<script src="/public/landing.js"></script>
</body></html>`;
}

module.exports = { renderStoreWidgetPage, textOn };
