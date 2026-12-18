// backend/views/stickerLandingPage.js — a store's code (/s/<code>) opened in a
// browser on an Apple phone: no app yet, or Safari showing the link instead
// of the App Clip. It tries the app, then offers the App Store.
//
// It looks like the store's App Clip card (Wes, 2026-12-18: "Can you make
// that web page look better? Perhaps like the app clip card?"): the store's
// photo filling the page, its name big in the cards' serif, "Love it here? /
// Save us on your map!" in gold, a gold button. No photo, or a code that
// isn't one store's: the charcoal street map and the generic card's words.
// It was a flat blue page that promised "Earn Rewards" at every store; no
// rewards wording here, since most stores' rewards aren't on.
//
// Pure: the route looks things up and hands them over. CSP runs no inline
// script, so the app hand-off stays in public/landing.js (it reads the metas).
const { escapeHtml: esc } = require('../utils/text');

const STYLE = `
:root{--ink:#111317;--gold:#F6C945;--soft:rgba(255,255,255,.82)}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;min-height:100dvh;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.45;color:#fff;background:var(--ink)}
.back{position:fixed;inset:0;z-index:-2;background:linear-gradient(135deg,#2E333B 0%,#111317 100%) center/cover no-repeat}
.grid{position:fixed;inset:0;z-index:-2;width:100%;height:100%}
.shade{position:fixed;inset:0;z-index:-1;background:linear-gradient(180deg,rgba(17,19,23,.30) 0%,rgba(17,19,23,.38) 34%,rgba(17,19,23,.86) 68%,rgba(17,19,23,.96) 100%)}
.shade.plain{background:radial-gradient(circle at 78% 30%,rgba(49,130,206,.20),rgba(49,130,206,0) 60%)}
.wrap{max-width:520px;margin:0 auto;min-height:100vh;min-height:100dvh;padding:calc(22px + env(safe-area-inset-top)) 24px calc(30px + env(safe-area-inset-bottom));display:flex;flex-direction:column;justify-content:flex-end}
.brand{display:flex;align-items:center;gap:7px;margin:0 0 auto;padding-bottom:48px;font-size:15px;font-weight:700;text-shadow:0 1px 8px rgba(0,0,0,.6)}
.brand svg{width:15px;height:21px;flex:0 0 auto}
h1{margin:0;font-family:ui-serif,"New York",Georgia,"Times New Roman",serif;font-weight:700;font-size:44px;line-height:1.04;letter-spacing:-.01em;text-shadow:0 2px 14px rgba(0,0,0,.65);overflow-wrap:break-word}
h1.long{font-size:36px}
.hook{margin:12px 0 0;font-family:ui-serif,"New York",Georgia,"Times New Roman",serif;font-weight:700;font-size:28px;line-height:1.15;color:var(--gold);text-shadow:0 2px 12px rgba(0,0,0,.6)}
.hook span{display:block}
h1.only{font-size:46px}h1.only span{display:block}h1.only .g{color:var(--gold)}
.lead{margin:16px 0 0;font-size:17px;color:var(--soft)}
.coupon{margin:18px 0 0;padding:12px 14px;border:1px dashed var(--gold);border-radius:14px;font-size:17px;font-weight:700;background:rgba(17,19,23,.45)}
.coupon span{display:block;margin-top:2px;font-weight:400;font-size:14px;color:var(--soft)}
.get{display:block;margin:24px 0 0;padding:15px 20px;border-radius:14px;background:var(--gold);color:#111317;font-size:18px;font-weight:800;text-align:center;text-decoration:none}
.fine{margin:14px 0 0;font-size:13px;color:rgba(255,255,255,.7);text-align:center}
`;

// The cards' street map (services/appClipExperienceService.streetGridSVG),
// drawn for a tall page; seeded, so it is the same picture every time
function streetGrid() {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const lines = [];
  for (let x = -300; x < 700; x += 46 + rnd() * 40) lines.push(`M${Math.round(x)},-30 L${Math.round(x + 170)},930`);
  for (let y = -60; y < 1100; y += 40 + rnd() * 46) lines.push(`M-30,${Math.round(y)} L430,${Math.round(y - 150)}`);
  return `<svg class="grid" viewBox="0 0 400 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
<g stroke="#fff" stroke-opacity=".05" fill="none"><path d="${lines.join(' ')}" stroke-width="2"/><path d="M-30,520 L430,330" stroke-width="7"/><path d="M110,-30 L250,930" stroke-width="7"/></g>
<path d="M232,304 C270,276 254,232 296,210 S338,156 346,116" fill="none" stroke="#fff" stroke-opacity=".4" stroke-width="2" stroke-dasharray="7 6" stroke-linecap="round"/>
${pin(232, 300, 0.3, '#C8442F')}${pin(298, 206, 0.3, '#D9A62E')}${pin(346, 110, 0.4, '#6A8F3C')}</svg>`;
}

const pin = (x, y, scale, color) => `<g transform="translate(${x},${y}) scale(${scale})"><path d="M0,-60 C-33,-60 -50,-35 -50,-12 C-50,20 0,60 0,60 C0,60 50,20 50,-12 C50,-35 33,-60 0,-60 Z" fill="${color}"/><circle cx="0" cy="-14" r="17" fill="#15171C"/></g>`;

const BRAND_PIN = '<svg viewBox="0 0 44 62" aria-hidden="true"><path d="M22 0C9.85 0 0 9.85 0 22c0 16.5 22 40 22 40s22-23.5 22-40C44 9.85 34.15 0 22 0z" fill="#3F8FDB"/><circle cx="22" cy="21" r="8" fill="#fff"/></svg>';

/** The store's photo as a CSS url(): https only, nothing that could end the url('…') or the attribute. */
const cssUrl = (url) => {
  const value = String(url || '').trim();
  if (!/^https:\/\//i.test(value)) return null;
  return value.replace(/[\s'"()\\<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
};

/**
 * Pure: the page's words. A store: its name, then the window card's ask and
 * answer. Not one store's code (JOINUS, or a code nobody owns): the generic
 * card's "Build your personal map!".
 */
function landingCopy({ storeName }) {
  const name = String(storeName || '').replace(/\s+/g, ' ').trim();
  if (!name) {
    return {
      name: null,
      hook: ['Build your', 'personal map!'],
      lead: 'Save your favorite places and share them with others.',
      fine: 'After installing, open FavCircles, or just scan the code again.',
      title: 'FavCircles'
    };
  }
  return {
    name,
    hook: ['Love it here?', 'Save us on your map!'],
    lead: `Save ${name} to your map and share it with friends.`,
    fine: `After installing, open FavCircles and ${name} is waiting for you, or just scan the code again.`,
    title: `${name} on FavCircles`
  };
}

/**
 * @param {object} p
 * @param {string} p.code            the scanned code
 * @param {?string} p.storeName      null for a code that isn't one store's
 * @param {?string} p.coverUrl       the store's photo
 * @param {?string} p.couponTitle    a flyer's coupon that came on the link
 * @param {?string} p.couponId
 * @param {string} p.appStoreUrl
 */
function renderStickerLanding({ code, storeName = null, coverUrl = null, couponTitle = null, couponId = null, appStoreUrl }) {
  const copy = landingCopy({ storeName });
  const photo = copy.name ? cssUrl(coverUrl) : null;
  const back = photo
    ? `<div class="back" style="background-image:url('${photo}')"></div><div class="shade"></div>`
    : `<div class="back"></div>${streetGrid()}<div class="shade plain"></div>`;
  const headline = copy.name
    ? `<h1${copy.name.length > 18 ? ' class="long"' : ''}>${esc(copy.name)}</h1>
<p class="hook"><span>${esc(copy.hook[0])}</span><span>${esc(copy.hook[1])}</span></p>`
    : `<h1 class="only"><span>${esc(copy.hook[0])}</span><span class="g">${esc(copy.hook[1])}</span></h1>`;
  const coupon = couponTitle
    ? `<p class="coupon">Your coupon: ${esc(couponTitle)}<span>Get the app and it's saved to you, so it's never left at home.</span></p>`
    : '';
  const couponQuery = couponId ? `&c=${couponId}` : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#111317">
<title>${esc(copy.title)}</title>
<style>${STYLE}</style></head>
<body>
${back}
<main class="wrap">
<p class="brand">${BRAND_PIN}FavCircles</p>
${headline}
<p class="lead">${esc(copy.lead)}</p>
${coupon}<a class="get" id="get-app" href="${esc(appStoreUrl)}" data-clipboard="favcircles-sticker:${code}${couponId ? `;c=${couponId}` : ''}">Get the App</a>
<p class="fine">${esc(copy.fine)}</p>
</main>
<meta name="fc-app-link" content="circles://sticker?code=${code}${couponQuery}">
<meta name="fc-store-url" content="${esc(appStoreUrl)}">
<script src="/public/landing.js"></script>
</body></html>`;
}

module.exports = { renderStickerLanding, landingCopy, cssUrl };
