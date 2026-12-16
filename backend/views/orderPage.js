// backend/views/orderPage.js — a store's public page behind
// <slug>.favcircles.com and order.favcircles.com/<slug> (services/orders/webOrderService): its website
// (Wes, 2026-11-09) — photos, about, hours, buttons, what's on, the menu with
// ordering when it's on, the waitlist when it's on, how to earn here. Server
// renders it all so the page reads without JavaScript;
// public/order-page.js adds the cart and checkout. CSP allows no inline
// code, so the menu rides in a JSON data block and the script is a file.
const { escapeHtml: esc } = require('../utils/text');

const { APP_STORE_URL } = require('../config/rewardConfig');
const designs = require('../services/storeSiteDesign');
const API_BASE = 'https://api.favcircles.com';

// JSON inside <script type="application/json">: no '<' at all, so nothing in
// a menu item's name can end the block or start a tag
const jsonBlock = (data) => JSON.stringify(data).replace(/</g, '\\u003c');

const STYLE = `
:root{--brand:#3182CE;--ink:#1A202C;--muted:#4A5568;--line:#E2E8F0;--bg:#F7FAFC;--card:#fff;--danger:#C53030}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;overflow-x:hidden;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",Helvetica,Arial,sans-serif;background:var(--bg);color:var(--ink);font-size:16px;line-height:1.45}
a{color:var(--brand)}button{font:inherit}
.wrap{max-width:720px;margin:0 auto;padding:0 16px 120px}
.cover{height:180px;background:var(--brand) center/cover no-repeat}
.head{padding:18px 0 10px}.head h1{margin:0 0 4px;font-size:28px;line-height:1.15}
.meta{margin:0;color:var(--muted);font-size:15px}.meta a{color:var(--muted)}
.lead{margin:10px 0 0;font-size:15px}.lead b{color:var(--brand)}
.hours{margin:10px 0 0}.hours summary{cursor:pointer;color:var(--muted);font-size:15px;list-style:none}.hours summary::-webkit-details-marker{display:none}
.hours table{border-collapse:collapse;margin-top:8px;font-size:15px}.hours td{padding:2px 14px 2px 0}.hours tr.today td{font-weight:700}
.banner{background:#EBF8FF;border:1px solid #BEE3F8;border-radius:12px;padding:12px 14px;margin:14px 0;font-size:15px;overflow-wrap:anywhere}
.chips{position:sticky;top:0;z-index:5;background:var(--bg);display:flex;gap:8px;overflow-x:auto;padding:10px 0;margin:6px -16px 0;padding-left:16px;padding-right:16px;scrollbar-width:none}.chips::-webkit-scrollbar{display:none}
.tips{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}.cloverField{height:44px;border:1px solid var(--line);border-radius:10px;padding:0 10px;margin-top:8px;background:#fff}.cloverSplit{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}.tips .chip{cursor:pointer;font:inherit;font-weight:600}
.chip{flex:0 0 auto;border:1px solid var(--line);background:var(--card);border-radius:999px;padding:8px 14px;font-size:14px;font-weight:600;color:var(--muted);text-decoration:none;white-space:nowrap}.chip.on{background:var(--brand);border-color:var(--brand);color:#fff}
section.menu{margin-top:18px;scroll-margin-top:64px}section.menu h2{font-size:20px;margin:0 0 8px}
.item{display:flex;width:100%;max-width:100%;text-align:left;gap:12px;align-items:flex-start;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;margin-bottom:10px;color:inherit;cursor:pointer;min-height:44px}
.item:disabled{cursor:default}.item .t{display:flex;flex-direction:column;flex:1 1 auto;min-width:0}.item .n{display:block;font-weight:600;font-size:16px;overflow-wrap:anywhere}.item .d{display:block;color:var(--muted);font-size:14px;margin-top:2px;overflow-wrap:anywhere}.item .p{flex:0 0 auto;font-weight:600;white-space:nowrap}
.shipto{border:0;padding:0;margin:0}.shipto legend{font-weight:700;margin:6px 0 2px;padding:0}.two{display:flex;gap:10px}.two .field{flex:1 1 0;min-width:0}
.item .ph{flex:0 0 64px;width:64px;height:64px;border-radius:10px;object-fit:cover;background:var(--line)}
.preview-note{margin:0;padding:8px 16px;background:#1A202C;color:#fff;font:600 14px/1.4 -apple-system,BlinkMacSystemFont,Helvetica,Arial,sans-serif;text-align:center}
.item .q{display:none;background:var(--brand);color:#fff;border-radius:999px;font-size:13px;font-weight:700;padding:2px 9px;margin-left:6px}.item.inCart .q{display:inline-block}
.tags{display:block;color:var(--muted);font-size:12px;margin-top:4px}
.bar{position:fixed;left:0;right:0;bottom:0;padding:12px 16px calc(12px + env(safe-area-inset-bottom));background:linear-gradient(transparent,var(--bg) 30%)}
.bar button{width:100%;max-width:688px;margin:0 auto;display:flex;justify-content:space-between;align-items:center;background:var(--brand);color:#fff;border:0;border-radius:14px;padding:16px 18px;font-size:17px;font-weight:700;box-shadow:0 10px 30px rgba(49,130,206,.35);cursor:pointer}
.bar[hidden]{display:none}
.dialog{position:fixed;inset:0;z-index:20;background:rgba(26,32,44,.5);display:flex;align-items:flex-end;justify-content:center}.dialog[hidden]{display:none}
.sheet{background:var(--card);width:100%;max-width:720px;border-radius:18px 18px 0 0;padding:18px 16px calc(18px + env(safe-area-inset-bottom));max-height:92vh;overflow:auto}
.sheet h3{margin:0 0 4px;font-size:20px}.sheet .d{color:var(--muted);font-size:15px}
.row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--line)}
.stepper{display:flex;align-items:center;gap:6px}.stepper button{width:40px;height:40px;border-radius:999px;border:1px solid var(--line);background:var(--card);font-size:20px;cursor:pointer}.stepper output{min-width:28px;text-align:center;font-weight:700}
.field{display:block;margin:12px 0}.field span{display:block;font-size:13px;font-weight:600;color:var(--muted);margin-bottom:4px}
input,textarea,select{width:100%;border:1px solid var(--line);border-radius:10px;padding:11px 12px;font-size:16px;background:var(--card);color:var(--ink)}textarea{min-height:64px;resize:vertical}
.primary{width:100%;background:var(--brand);color:#fff;border:0;border-radius:12px;padding:15px;font-size:17px;font-weight:700;cursor:pointer;margin-top:12px}.primary:disabled{opacity:.6;cursor:default}
.ghost{background:none;border:0;color:var(--brand);font-weight:600;font-size:15px;padding:10px 0;cursor:pointer}.danger{color:var(--danger)}
.total{display:flex;justify-content:space-between;font-weight:700;font-size:17px;padding:12px 0}
.err{color:var(--danger);font-size:14px;margin:8px 0 0}.err:empty{display:none}
.hp{position:absolute;left:-9999px;top:-9999px;height:0;overflow:hidden}
.status{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px;margin-top:18px}
.status .big{font-size:22px;font-weight:800;margin:0 0 6px}.status .sub{color:var(--muted);margin:0}
.status ul{list-style:none;padding:0;margin:14px 0 0}.status li{display:flex;justify-content:space-between;padding:6px 0;border-top:1px solid var(--line)}
footer{margin-top:40px;text-align:center;color:var(--muted);font-size:14px}footer a.inapp{display:inline-block;margin-top:12px;font-weight:600}footer a.get{display:inline-block;margin-top:8px;background:var(--brand);color:#fff;padding:10px 18px;border-radius:10px;text-decoration:none;font-weight:700}
.actions{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 0}.actions a{display:inline-block;background:var(--card);border:1px solid var(--line);border-radius:999px;padding:9px 14px;font-weight:600;text-decoration:none;color:var(--ink)}.actions a.go{background:var(--brand);border-color:var(--brand);color:#fff}
.headline{margin:6px 0 0;font-size:20px;font-weight:700;line-height:1.25;overflow-wrap:anywhere}.tagline{margin:6px 0 0;font-size:16px;color:var(--muted);line-height:1.45;overflow-wrap:anywhere}
.about{margin:14px 0 0;font-size:16px;line-height:1.5;overflow-wrap:anywhere}
.score{display:flex;gap:10px;flex-wrap:wrap;margin:14px 0 0}.score a{color:inherit;text-decoration:none}.score div,.score a{flex:1 1 140px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px}.score b{display:block;font-size:22px}.score span{color:var(--muted);font-size:13px}
.photos{display:flex;gap:8px;overflow-x:auto;margin:16px -16px 0;padding:0 16px;scrollbar-width:none}.photos::-webkit-scrollbar{display:none}.photos img{flex:0 0 auto;width:220px;height:160px;object-fit:cover;border-radius:14px;background:var(--line)}
section.site{margin-top:22px}section.site h2{font-size:20px;margin:0 0 8px}
.note{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;margin-bottom:10px}.note b{display:block;font-size:16px}.note .when{color:var(--brand);font-weight:600;font-size:14px}.note p{margin:4px 0 0;color:var(--muted);font-size:15px;overflow-wrap:anywhere}
.earn{background:#EBF8FF;border:1px solid #BEE3F8;border-radius:14px;padding:14px;margin-top:12px;font-size:15px}.earn ul{margin:8px 0 0;padding-left:18px}
.wait{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;margin-top:12px}.wait .big{font-size:20px;font-weight:800;margin:0 0 4px}.wait .sub{color:var(--muted);margin:0}.wait .inline{display:flex;gap:8px}.wait .inline label{flex:1}
@media (prefers-color-scheme:dark){:root{--ink:#F7FAFC;--muted:#A0AEC0;--line:#2D3748;--bg:#111827;--card:#1A202C}.banner,.earn{background:#1A365D;border-color:#2C5282}.chips{background:var(--bg)}}
`;

// The storefront look (Wes, 2026-12-10: "more impressive even with ordering
// turned off … a basic store front like finderscoffee.com"): a full-width
// photo with the name and one big button, quick facts, then sections. The
// classic look stays behind STORE_SITE_CLASSIC=1.
const STOREFRONT_STYLE = `
.hero{position:relative;min-height:440px;height:68vh;max-height:620px;background:#1A202C center/cover no-repeat;display:flex;align-items:flex-end;color:#fff}
.hero.noimg{background:linear-gradient(135deg,#1A365D,#3182CE)}
.hero::before{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.25) 0%,rgba(0,0,0,.05) 35%,rgba(0,0,0,.72) 100%)}
.hero-in{position:relative;width:100%;max-width:720px;margin:0 auto;padding:0 20px 34px}
.kicker{margin:0 0 8px;font-size:13px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;opacity:.9}
.hero h1{margin:0;font-family:Georgia,"Times New Roman",serif;font-size:44px;line-height:1.05;letter-spacing:-.01em;overflow-wrap:anywhere}
.hero-line{margin:12px 0 0;font-size:18px;line-height:1.4;opacity:.95;max-width:34em}
.hero-cta{display:flex;flex-wrap:wrap;gap:10px;margin-top:22px}
.cta{display:inline-flex;align-items:center;justify-content:center;min-height:50px;padding:0 24px;border-radius:999px;background:#fff;color:#1A202C;font-weight:800;font-size:16px;text-decoration:none;letter-spacing:.02em}
.cta.glass{background:rgba(255,255,255,.14);color:#fff;border:1px solid rgba(255,255,255,.4);font-weight:700}
.facts{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;padding:16px 0 4px;font-size:15px;color:var(--muted)}
.facts .open{font-weight:700;color:#2F855A}.facts .closed{font-weight:700;color:var(--danger)}
.facts .star{font-weight:700;color:var(--ink)}
.pills{display:flex;flex-wrap:wrap;gap:6px}.pills span{border:1px solid var(--line);border-radius:999px;padding:4px 10px;font-size:13px;color:var(--muted);background:var(--card)}
.sf h2{font-family:Georgia,"Times New Roman",serif;font-size:26px;margin:0 0 12px;letter-spacing:-.01em}
.sf{margin-top:34px}
.sf .about{margin:0;font-size:17px;line-height:1.6}.sf .aboutFrom{margin:8px 0 0;color:var(--muted);font-size:13px}
.sf .photos{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:0;padding:0;overflow:visible}.sf .photos img{width:100%;height:auto;aspect-ratio:1/1;object-fit:cover;border-radius:12px;background:var(--line);display:block}
.sf .photos img:first-child{grid-column:1/-1;aspect-ratio:16/10}
@media (min-width:640px){.sf .photos{grid-template-columns:1fr 1fr 1fr}.hero h1{font-size:60px}}
.hero .headline{margin:12px 0 0;font-size:20px;color:#fff}.hero .tagline{margin:6px 0 0;font-size:16px;color:rgba(255,255,255,.9)}
.wrap>.score{margin-top:10px}
.visit{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:18px}
.visit table{border-collapse:collapse;width:100%;font-size:15px;margin-top:4px}.visit td{padding:6px 0;border-bottom:1px solid var(--line)}.visit td:last-child{text-align:right}
.visit tr:last-child td{border-bottom:0}.visit tr.today td{font-weight:800}
.visit .addr{margin:14px 0 0;font-size:16px}
.visit .actions{margin-top:12px}
.joinCard{background:linear-gradient(135deg,#1A365D,#3182CE);color:#fff;border-radius:18px;padding:22px}
.joinCard b{display:block;font-family:Georgia,"Times New Roman",serif;font-size:22px;margin-bottom:6px}.joinCard p{margin:0;opacity:.92;font-size:15px}
.joinCard a{display:inline-block;margin-top:14px;background:#fff;color:#1A365D;border-radius:999px;padding:11px 20px;font-weight:800;text-decoration:none}
.sf-foot{margin-top:44px;padding-top:22px;border-top:1px solid var(--line);text-align:center;color:var(--muted);font-size:14px}
.sf-foot .nm{font-family:Georgia,"Times New Roman",serif;font-size:20px;color:var(--ink);margin:0 0 6px}
`;
const classicSite = () => process.env.STORE_SITE_CLASSIC === '1';

// Under a store's own design: the page is as wide as the screen, the look
// doesn't flip with the phone's dark mode (the design chose its colours),
// and the sticky menu chips take the design's background.
const DESIGN_BASE = `
body.designed{background:var(--bg)}
.fc-foot{padding-bottom:120px}.fc-foot footer{margin-top:40px}
.preview-note{margin:0;padding:8px 16px;background:#1A202C;color:#fff;font:600 14px/1.4 -apple-system,BlinkMacSystemFont,Helvetica,Arial,sans-serif;text-align:center}
@media (prefers-color-scheme:dark){:root{--ink:#1A202C;--muted:#4A5568;--line:#E2E8F0;--bg:#F7FAFC;--card:#fff}.banner,.earn{background:#EBF8FF;border-color:#BEE3F8}}
`;

const head = ({ title, description, url, image, noindex, extraMeta = '', extraStyle = '' }) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${noindex ? '<meta name="robots" content="noindex">' : ''}
<link rel="canonical" href="${esc(url)}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website"><meta property="og:url" content="${esc(url)}"><meta property="og:site_name" content="FavCircles">
${image ? `<meta property="og:image" content="${esc(image)}">` : ''}
<meta name="theme-color" content="#3182CE">
<link rel="apple-touch-icon" href="https://favcircles.com/app-icon.png">
${extraMeta}
<style>${STYLE}</style>${extraStyle}
</head>`;

// Get the app → the store's own window link (Wes, 2026-12-02: "can it open
// that store's App Clip for them? And walk them through the app clip sign
// up"). On an iPhone the link brings up the store's App Clip, which signs the
// person up and saves the store; with the app installed it opens the store
// there; anywhere else its page offers the App Store. A store with no window
// code keeps the plain App Store link. People who already have the app also
// get a link straight to this store's place page.
const getAppUrl = (p) => (p.windowUrl && /^https:\/\//.test(p.windowUrl) ? p.windowUrl : APP_STORE_URL);
const footer = (p) => `<footer>Powered by <b>FavCircles</b> · ${p.onlineOnly ? `follow ${esc(p.name)} for its news and offers` : `save ${esc(p.name)} to your map and earn rewards there`}<br>
<a class="get" href="${esc(getAppUrl(p))}" target="_blank" rel="noopener">Get the app</a>${p.globalPlaceId ? `<br><a class="inapp" href="${API_BASE}/place/${esc(p.globalPlaceId)}" target="_blank" rel="noopener">Have the app? Open this store</a>` : ''}</footer>`;

const hoursHtml = (hours) => {
  if (!hours) return '';
  const today = new Date().getDay();
  return `<details class="hours"><summary>Hours ▾</summary><table>${hours.map((h) =>
    `<tr${h.day === today ? ' class="today"' : ''}><td>${esc(h.label)}</td><td>${esc(h.text)}</td></tr>`).join('')}</table></details>`;
};

// Menu prices are free text ("9", "4.50", "$12", "MP"): anything numeric
// prints as $X.XX (Wes, 2026-10-28); anything else as the owner typed it
const priceText = (price) => {
  const m = /^\s*\$?\s*(\d+(?:\.\d{1,2})?)\s*$/.exec(String(price || ''));
  return m ? `$${Number(m[1]).toFixed(2)}` : (price || '');
};

const itemHtml = (item, canOrder) => `<button class="item" type="button" data-item-id="${esc(item.id)}"${canOrder ? '' : ' disabled'}>
${item.photoUrl ? `<img class="ph" src="${esc(item.photoUrl)}" alt="" loading="lazy">` : ''}<span class="t"><span class="n">${esc(item.name)}<span class="q" data-qty></span></span>${item.description ? `<span class="d">${esc(item.description)}</span>` : ''}${item.tags && item.tags.length ? `<span class="tags">${esc(item.tags.join(' · '))}</span>` : ''}</span>
<span class="p">${esc(priceText(item.price))}</span></button>`;

/**
 * The store page. `base` is '' on the ordering host and '/order' on the
 * API host, so links work on both.
 */
const dayText = (event) => [event.localDate, event.localTime].filter(Boolean).join(' · ');

/** schema.org LocalBusiness for search engines: what the page already shows, nothing more. */
const jsonLd = (p, url) => {
  const data = {
    '@context': 'https://schema.org', '@type': p.onlineOnly ? 'OnlineStore' : 'LocalBusiness', name: p.name, url,
    ...(p.email ? { email: p.email } : {}),
    ...(p.address ? { address: p.address } : {}),
    ...(p.phone ? { telephone: p.phone } : {}),
    ...(p.description ? { description: p.description } : {}),
    ...(p.photos && p.photos.length ? { image: p.photos } : (p.coverPhotoUrl ? { image: [p.coverPhotoUrl] } : {})),
    ...(p.location ? { geo: { '@type': 'GeoCoordinates', latitude: p.location.latitude, longitude: p.location.longitude } } : {}),
    ...(p.score && p.score.google && p.score.google.total > 0
      ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: p.score.google.rating, reviewCount: p.score.google.total } } : {})
  };
  if (p.ordering && p.ordering.enabled) data.potentialAction = { '@type': 'OrderAction', target: url };
  return `<script type="application/ld+json">${jsonBlock(data)}</script>`;
};

// A score opens where its reviews are, in a new tab so the store's page stays (Wes, 2026-12-10)
const scoreCell = (href, inner) => href
  ? `<a href="${esc(href)}" target="_blank" rel="noopener">${inner}</a>`
  : `<div>${inner}</div>`;

const scoreHtml = (score, { placeUrl = null } = {}) => {
  if (!score) return '';
  const cells = [];
  if (typeof score.average === 'number') {
    const who = score.recommend > 0 ? `${score.recommend} of ${score.ratings} recommend it` : `${score.ratings} rating${score.ratings === 1 ? '' : 's'}`;
    cells.push(scoreCell(placeUrl, `<b>${esc(String(score.average))}<small>/10</small></b><span>FavCircles score · ${esc(who)}</span>`));
  }
  if (score.google) {
    cells.push(scoreCell(score.google.url, `<b>${esc(Number(score.google.rating).toFixed(1))}★</b><span>Google · ${esc(String(score.google.total))} review${score.google.total === 1 ? '' : 's'} ›</span>`));
  }
  return cells.length ? `<div class="score">${cells.join('')}</div>` : '';
};

const announcementsHtml = (list) => list && list.length ? `<section class="site" id="news"><h2>What's on</h2>${list.map((a) =>
  `<div class="note"><b>${esc(a.title)}</b>${a.event ? `<span class="when">${esc(dayText(a.event))}${a.event.isFree ? ' · Free' : ''}</span>` : ''}${a.message ? `<p>${esc(a.message)}</p>` : ''}</div>`).join('')}</section>` : '';

const earnHtml = (earn, name) => {
  if (!earn) return '';
  const first = earn.firstReward ? ` ${earn.firstReward.pointsCost} points = ${esc(earn.firstReward.title)}.` : '';
  const list = earn.offers && earn.offers.length > 1 ? `<ul>${earn.offers.map((o) => `<li>${esc(o.title)} · ${o.pointsCost} pts</li>`).join('')}</ul>` : '';
  return `<div class="earn"><b>Earn rewards here with FavCircles.</b> Every visit earns ${earn.earnRate} points at ${esc(name)}.${first}${list}</div>`;
};

const waitlistHtml = (p, base) => p.waitlist && p.waitlist.enabled ? `<section class="site" id="waitlist"><h2>Waitlist</h2>
<div class="wait">
<div id="waitlistStatus" aria-live="polite" hidden></div>
<p class="sub" id="waitlistScan">Waiting for a table? Scan the QR code at ${esc(p.name || 'the store')} to join the line. The host quotes about ${p.waitlist.quoteMinutes} minutes per party ahead of you.</p>
<form id="waitlistForm" hidden novalidate></form>
<p class="err" id="waitlistError" role="alert"></p>
<div style="text-align:center"><button type="button" class="ghost danger" id="waitlistLeave" hidden>Leave the line</button></div>
</div>
<script type="application/json" id="waitlist-data">${jsonBlock({ slug: p.slug, base, joinUrl: null })}</script>
<script src="/public/store-waitlist.js" defer></script>
</section>` : '';

/**
 * The store's page (Wes, 2026-11-09: its website): photos, about, hours,
 * buttons, what's on, the menu with ordering when it's on, the waitlist
 * when it's on, and how to earn here. `base` is '' on the ordering host
 * and '/order' on the API host, so links work on both.
 */
// The owner's choices (venueStorefront.siteSettings): a hidden section is
// taken out of the data before anything is drawn, so it is gone from the
// page, its description and what search engines are told alike. Hiding the
// menu takes ordering with it; the cover photo and the name always stay.
const withoutHidden = (p) => {
  const hidden = new Set((p.site && p.site.hide) || []);
  if (!hidden.size) return p;
  const v = { ...p };
  if (hidden.has('photos')) v.photos = [];
  if (hidden.has('about')) v.description = null;
  if (hidden.has('hours')) v.hours = null;
  if (hidden.has('score')) v.score = null;
  if (hidden.has('news')) v.announcements = [];
  if (hidden.has('menu')) { v.menu = { ...(p.menu || {}), sections: [] }; v.ordering = null; }
  if (hidden.has('waitlist')) v.waitlist = null;
  if (hidden.has('rewards')) v.earn = null;
  return v;
};

/** The storefront look's page body (STOREFRONT_STYLE). Same parts as the classic look, laid out as a site. */
function storefrontBody(p, { site, canOrder, hasMenu, mapsHref, actions, block, lead }) {
  const today = new Date().getDay();
  const telHref = p.phone ? `tel:${p.phone.replace(/[^+\d]/g, '')}` : null;
  // Under the name: the owner's headline and tagline (the About has its own
  // section, so it isn't repeated here)
  const photos = (p.photos || []).filter((u) => u !== p.coverPhotoUrl).slice(0, 7);
  // The first button is white: Order online where they take orders, else
  // Directions (no "coming soon": it confused owners seeing their page for
  // the first time; Wes, 2026-12-10)
  const heroButtons = [
    canOrder ? `<a class="cta" href="#menu-top">Order online</a>` : '',
    mapsHref ? `<a class="cta${canOrder ? ' glass' : ''}" href="${esc(mapsHref)}" target="_blank" rel="noopener">Directions</a>` : '',
    telHref ? `<a class="cta glass" href="${esc(telHref)}">Call</a>` : '',
    p.onlineOnly && p.email ? `<a class="cta${canOrder ? ' glass' : ''}" href="mailto:${esc(p.email)}">Email us</a>` : ''
  ].join('');
  const facts = [
    p.openNow ? `<span class="${p.openNow.open ? 'open' : 'closed'}">${esc(p.openNow.text)}</span>` : '',
    p.goodToKnow && p.goodToKnow.length ? `<span class="pills">${p.goodToKnow.map((g) => `<span>${esc(g)}</span>`).join('')}</span>` : ''
  ].filter(Boolean).join('');
  // The menu when the store has one (to read, or to order from); nothing otherwise
  const menuSection = hasMenu ? `<section class="sf" id="menu-wrap">${lead}${block.menu}</section>` : '';
  const hoursRows = (p.hours || []).map((h) => `<tr${h.day === today ? ' class="today"' : ''}><td>${esc(h.day === today ? 'Today' : h.label)}</td><td>${esc(h.text)}</td></tr>`).join('');
  const visit = (p.hours || p.address || p.phone || (p.onlineOnly && actions.length)) ? `<section class="sf" id="visit"><h2>${p.onlineOnly ? 'Contact' : 'Visit us'}</h2><div class="visit">
${hoursRows ? `<table>${hoursRows}</table>` : ''}
${p.address ? `<p class="addr"><a href="${esc(mapsHref)}" target="_blank" rel="noopener">${esc(p.address)}</a></p>` : ''}
${actions.length ? `<div class="actions">${actions.map((a) => `<a${a.go ? ' class="go"' : ''} href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.label)}</a>`).join('')}</div>` : ''}
</div></section>` : '';
  const sectionOf = {
    news: block.news ? `<div class="sf">${block.news}</div>` : '',
    waitlist: block.waitlist ? `<div class="sf">${block.waitlist}</div>` : '',
    menu: menuSection,
    photos: photos.length ? `<section class="sf" id="photos"><h2>Photos</h2><div class="photos">${photos.map((u) => `<img src="${esc(u)}" alt="" loading="lazy">`).join('')}</div></section>` : '',
    rewards: ''
  };
  // The owner may move one section first (Manage Store → website), as on the classic look
  const order = ['news', 'waitlist', 'menu', 'photos', 'rewards'];
  if (site.first && order.includes(site.first)) order.unshift(...order.splice(order.indexOf(site.first), 1));
  const join = p.earn ? block.rewards
    : p.onlineOnly
      ? `<div class="joinCard"><b>Love ${esc(p.name)}?</b><p>Follow it on FavCircles and you hear about its news and offers first.</p><a href="${esc(getAppUrl(p))}" target="_blank" rel="noopener">Follow ${esc(p.name)}</a></div>`
      : `<div class="joinCard"><b>Love ${esc(p.name)}?</b><p>Save it on FavCircles: it goes on your map, and you hear about its specials and events first.</p><a href="${esc(getAppUrl(p))}" target="_blank" rel="noopener">Save ${esc(p.name)}</a></div>`;
  sectionOf.rewards = `<section class="sf" id="rewards">${join}</section>`;
  return `<div class="hero${p.coverPhotoUrl ? '' : ' noimg'}"${p.coverPhotoUrl ? ` style="background-image:url('${esc(p.coverPhotoUrl)}')"` : ''} role="img" aria-label="${esc(p.name)}">
<div class="hero-in">
${p.kicker ? `<p class="kicker">${esc(p.kicker)}</p>` : ''}
<h1>${esc(p.name)}</h1>
${site.headline ? `<p class="headline">${esc(site.headline)}</p>` : ''}
${site.tagline ? `<p class="tagline">${esc(site.tagline)}</p>` : ''}
<div class="hero-cta">${heroButtons}</div>
</div></div>
<div class="wrap">
${facts ? `<div class="facts">${facts}</div>` : ''}
${scoreHtml(p.score, { placeUrl: p.globalPlaceId ? `${API_BASE}/place/${p.globalPlaceId}` : null })}
${p.description ? `<section class="sf" id="about"><h2>About</h2><p class="about">${esc(p.description)}</p>${p.aboutSource === 'website' && p.aboutFrom ? `<p class="aboutFrom">From ${esc(p.aboutFrom)}</p>` : ''}</section>` : ''}
${order.map((k) => sectionOf[k]).join('\n')}
${visit}
<div class="sf-foot"><p class="nm">${esc(p.name)}</p>${p.address ? `<div>${esc(p.address)}</div>` : ''}${p.phone ? `<div><a href="${esc(telHref)}">${esc(p.phone)}</a></div>` : ''}${p.onlineOnly && p.email ? `<div><a href="mailto:${esc(p.email)}">${esc(p.email)}</a></div>` : ''}
${footer(p)}</div>
</div>`;
}

function renderOrderPage(shown, { base = '', canonicalUrl, noindex = false, cardCheck = null, payment = null, storePreview = null } = {}) {
  const p = withoutHidden(shown);
  const site = p.site || {};
  const canOrder = !!(p.ordering && p.ordering.enabled);
  const sections = (p.menu && p.menu.sections) || [];
  const hasMenu = sections.length > 0;
  // How orders reach customers (orders/fulfilmentRules): pickup, shipped, or a service
  const mode = (canOrder && p.ordering.fulfilment && p.ordering.fulfilment.mode) || 'pickup';
  const counter = mode === 'pickup';
  const shippingCents = (canOrder && p.ordering.fulfilment && p.ordering.fulfilment.shippingCents) || 0;
  // "Finders' Coffee · Charlotte, NC" (the last two address parts read "28203, United States", 2026-12-16)
  const titleCity = p.address ? require('../services/storeAbout').cityOf(p.address) : null;
  const title = canOrder ? `Order from ${p.name}` : `${p.name}${titleCity ? ` · ${titleCity}` : ''}`;
  const description = p.description
    ? p.description.slice(0, 155)
    : site.tagline ? site.tagline.slice(0, 155)
    : canOrder
      ? (counter ? `Order ahead from ${p.name} and pay at pickup.${p.address ? ` ${p.address}.` : ''}` : `Order online from ${p.name}.`)
      : `${p.name}: hours, photos, what's on${hasMenu ? `, the ${p.offeringsLabel.toLowerCase()}` : ''} and rewards.${p.address ? ` ${p.address}.` : ''}`;
  const mapsHref = p.address ? `https://maps.apple.com/?q=${encodeURIComponent(p.address)}` : null;
  const photos = (p.photos || []).filter((u) => u !== p.coverPhotoUrl);
  const actions = [
    ...(mapsHref ? [{ label: 'Directions', url: mapsHref, go: false }] : []),
    ...(p.phone ? [{ label: 'Call', url: `tel:${p.phone.replace(/[^+\d]/g, '')}`, go: false }] : []),
    ...(p.onlineOnly && p.email ? [{ label: 'Email', url: `mailto:${p.email}`, go: false }] : []),
    ...(p.website ? [{ label: 'Website', url: p.website, go: false }] : []),
    ...((p.actions || []).map((a) => ({ label: a.label, url: a.url, go: a.key === 'reserve' || a.key === 'order' })))
  ];
  // The blocks under the header, in their usual order; the owner may move one first
  const block = {
    photos: photos.length ? `<div class="photos">${photos.map((u) => `<img src="${esc(u)}" alt="" loading="lazy">`).join('')}</div>` : '',
    news: announcementsHtml(p.announcements),
    waitlist: waitlistHtml(p, base),
    menu: `${hasMenu ? `<section class="site" id="menu-top"><h2>${esc(canOrder ? `Order from the ${p.offeringsLabel.toLowerCase()}` : p.offeringsLabel)}</h2></section>` : ''}
${hasMenu && sections.length > 1 ? `<nav class="chips" aria-label="${esc(p.offeringsLabel)} sections">${sections.map((s, i) => `<a class="chip${i === 0 ? ' on' : ''}" href="#s-${esc(s.id)}">${esc(s.name)}</a>`).join('')}</nav>` : ''}
<main id="menu">
${sections.map((s) => `<section class="menu" id="s-${esc(s.id)}"><h2>${esc(s.name)}</h2>${s.items.map((i) => itemHtml(i, canOrder)).join('')}</section>`).join('')}
</main>`,
    rewards: earnHtml(p.earn, p.name)
  };
  const order = ['photos', 'news', 'waitlist', 'menu', 'rewards'];
  if (site.first && order.includes(site.first)) order.unshift(...order.splice(order.indexOf(site.first), 1));
  const blocks = order.map((k) => block[k]);
  const shipNote = canOrder && p.ordering.fulfilment && p.ordering.fulfilment.note;
  const lead = !canOrder ? ''
    : counter ? `<p class="lead">Order ahead · <b>${p.ordering.payment ? 'pay online' : 'pay at pickup'}</b> · usually ready in ${p.ordering.leadMinutes} min${p.ordering.note ? `<br><span class="meta">${esc(p.ordering.note)}</span>` : ''}</p>`
      : `<p class="lead">${mode === 'ship' ? `Order online · <b>${shippingCents ? `$${(shippingCents / 100).toFixed(2)} shipping` : 'free shipping'}</b> · ships in the U.S.` : 'Order online · <b>pay by card</b>'}${shipNote || p.ordering.note ? `<br><span class="meta">${esc(shipNote || p.ordering.note)}</span>` : ''}</p>`;
  // The header's parts, named so a store's own design can place each one (services/storeSiteDesign BLOCKS)
  const part = {
    cover: p.coverPhotoUrl ? `<div class="cover" style="background-image:url('${esc(p.coverPhotoUrl)}')" role="img" aria-label="${esc(p.name)}"></div>` : '',
    name: `<h1>${esc(p.name)}</h1>`,
    address: p.address ? `<p class="meta"><a href="${esc(mapsHref)}" target="_blank" rel="noopener">${esc(p.address)}</a></p>` : '',
    phone: p.phone ? `<p class="meta"><a href="tel:${esc(p.phone.replace(/[^+\d]/g, ''))}">${esc(p.phone)}</a></p>` : '',
    hours: hoursHtml(p.hours),
    buttons: actions.length ? `<div class="actions">${actions.map((a) => `<a${a.go ? ' class="go"' : ''} href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.label)}</a>`).join('')}</div>` : '',
    about: p.description ? `<p class="about">${esc(p.description)}</p>` : '',
    score: scoreHtml(p.score, { placeUrl: p.globalPlaceId ? `${API_BASE}/place/${p.globalPlaceId}` : null })
  };
  // A store's own design (services/storeSiteDesignService): its cleaned HTML
  // is the page, with the live parts dropped in where it placed them. The
  // ordering sheets and the footer below stay ours.
  const design = p.design || null;
  const pageHead = design
    ? head({
      title: design.title || title, description: design.description || description, url: canonicalUrl, image: p.coverPhotoUrl,
      noindex: noindex || design.preview === true,
      extraMeta: `${jsonLd(p, canonicalUrl)}${designs.fontsHref(design.fonts) ? `\n<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="${esc(designs.fontsHref(design.fonts))}">` : ''}`,
      extraStyle: `\n<style>${DESIGN_BASE}</style>\n<style>${design.css || ''}</style>`
    })
    : head({ title, description, url: canonicalUrl, image: p.coverPhotoUrl, noindex, extraMeta: jsonLd(p, canonicalUrl),
      extraStyle: classicSite() ? '' : `\n<style>${STOREFRONT_STYLE}</style>` });
  const middle = !design && !classicSite()
    ? storefrontBody(p, { site, canOrder, hasMenu, mapsHref, actions, block, lead })
    : design
    ? `${design.preview ? '<p class="preview-note">Preview: only people with this link see this draft.</p>' : ''}
${designs.fillBlocks(design.html, { ...part, ...block, menu: `${lead}${block.menu}` })}
<div class="wrap fc-foot">${footer(p)}</div>`
    : `${part.cover}
<div class="wrap">
<header class="head">
${part.name}
${site.headline ? `<p class="headline">${esc(site.headline)}</p>` : ''}
${site.tagline ? `<p class="tagline">${esc(site.tagline)}</p>` : ''}
${part.address}
${part.phone}
${part.hours}
${part.buttons}
${part.about}
${part.score}
${lead}
</header>
${blocks.join('\n')}
${footer(p)}
</div>`;
  return `${pageHead}
<body${design ? ' class="designed"' : ''}>
${storePreview ? `<p class="preview-note store-preview">${storePreview === 'pending' ? 'Preview: this store is waiting for FavCircles to approve it. Only people with this link can see it.' : 'Preview: this store isn’t open yet.'}</p>` : ''}
${middle}
${canOrder ? `
<div class="bar" id="bar" hidden><button type="button" id="viewOrder"><span>View order · <span id="barCount">0</span> items</span><span id="barTotal"></span></button></div>
<div class="dialog" id="itemDialog" hidden role="dialog" aria-modal="true" aria-labelledby="itemName"><div class="sheet">
<h3 id="itemName"></h3><p class="d" id="itemDesc"></p>
<div class="row"><span id="itemPrice"></span><div class="stepper"><button type="button" id="qtyMinus" aria-label="Fewer">−</button><output id="qty">1</output><button type="button" id="qtyPlus" aria-label="More">+</button></div></div>
<label class="field"><span>Anything to note? (optional)</span><input id="itemNote" maxlength="200" placeholder="No onions, extra sauce…"></label>
<button type="button" class="primary" id="itemAdd">Add to order</button>
<div style="text-align:center"><button type="button" class="ghost danger" id="itemRemove" hidden>Remove from order</button> <button type="button" class="ghost" id="itemClose">Close</button></div>
</div></div>
<div class="dialog" id="cartDialog" hidden role="dialog" aria-modal="true" aria-labelledby="cartTitle"><div class="sheet">
<h3 id="cartTitle">Your order</h3>
<div id="cartLines"></div>
${payment ? `<div id="payTotals">
<div class="row"><span>Subtotal</span><span id="paySubtotal"></span></div>
${payment.taxRateBps ? `<div class="row"><span>Tax</span><span id="payTax"></span></div>` : ''}
${mode === 'ship' ? `<div class="row"><span>Shipping</span><span id="payShipping"></span></div>` : ''}
${payment.tips ? `<div class="field"><span>Tip the staff</span><div class="tips" id="payTips" role="radiogroup" aria-label="Tip">${[0, ...payment.tipPercents].map((t) => `<button type="button" class="chip${t === 0 ? ' on' : ''}" data-tip="${t}" role="radio" aria-checked="${t === 0}">${t === 0 ? 'No tip' : `${t}%`}</button>`).join('')}</div></div>
<div class="row"><span>Tip</span><span id="payTip"></span></div>` : ''}
<div class="total"><span>Total</span><span id="payTotal"></span></div>
<p class="d">${payment.captureOn === 'pickup' && counter
    ? `Your card is charged when you pick up your order. If ${esc(p.name)} can’t take it, nothing is charged.`
    : `Your card is charged when ${esc(p.name)} accepts your order. If they can’t take it, nothing is charged.`}</p>
</div>` : `<div class="total"><span>Estimate</span><span id="cartTotal"></span></div>
<p class="d">You pay at the counter when you pick up. Nothing is charged here.</p>`}
<form id="checkout" novalidate>
<label class="field"><span>Your name</span><input name="name" autocomplete="name" required maxlength="60"></label>
<label class="field"><span>Phone (the store may call about your order)</span><input name="phone" type="tel" autocomplete="tel" inputmode="tel" required></label>
<label class="field"><span>${counter ? 'Email for updates (optional)' : 'Email (order updates and tracking go here)'}</span><input name="email" type="email" autocomplete="email" maxlength="120"${counter ? '' : ' required'}></label>
${counter ? `<label class="field"><span>Pickup</span><select name="pickup" id="pickup"><option value="asap">As soon as it's ready (about ${p.ordering.leadMinutes} min)</option></select></label>` : ''}
${mode === 'ship' ? `<fieldset class="shipto"><legend>Ship to</legend>
<label class="field"><span>Name on the package</span><input name="shipName" autocomplete="shipping name" maxlength="80" required></label>
<label class="field"><span>Street address</span><input name="shipLine1" autocomplete="shipping address-line1" maxlength="120" required></label>
<label class="field"><span>Apartment, suite (optional)</span><input name="shipLine2" autocomplete="shipping address-line2" maxlength="120"></label>
<label class="field"><span>City</span><input name="shipCity" autocomplete="shipping address-level2" maxlength="80" required></label>
<div class="two"><label class="field"><span>State</span><input name="shipState" autocomplete="shipping address-level1" maxlength="2" placeholder="NC" required></label>
<label class="field"><span>Zip</span><input name="shipZip" autocomplete="shipping postal-code" inputmode="numeric" maxlength="10" required></label></div>
</fieldset>` : ''}
<label class="field"><span>Note for the store (optional)</span><textarea name="note" maxlength="300"></textarea></label>
${cardCheck ? `<div class="field" id="cardBox"><span>Card to hold your order</span>
<p class="d">${esc(p.name)} asks for a card with each order. We check it for $0 and never charge it; you pay at the counter as usual.</p>
<div id="cardElement"></div></div>` : ''}
${payment && payment.provider === 'stripe' ? `<div class="field" id="payBox"><span>Pay</span>
<div id="stripePay"></div></div>` : ''}
${payment && payment.provider === 'clover' ? `<div class="field" id="payBox"><span>Pay</span>
<div class="cloverRow"><div id="cloverNumber" class="cloverField"></div></div>
<div class="cloverRow cloverSplit"><div id="cloverDate" class="cloverField"></div><div id="cloverCvv" class="cloverField"></div><div id="cloverZip" class="cloverField"></div></div></div>` : ''}
${payment && payment.provider === 'square' ? `<div class="field" id="payBox"><span>Pay</span>
<div id="sqWallets"><div id="sqApplePay" hidden role="button" aria-label="Pay with Apple Pay" style="height:48px;border-radius:10px;-webkit-appearance:-apple-pay-button;-apple-pay-button-type:plain;-apple-pay-button-style:black;cursor:pointer;margin-bottom:8px"></div><div id="sqGooglePay" style="margin-bottom:8px"></div></div>
<div id="sqCard"></div></div>` : ''}
<div class="hp" aria-hidden="true"><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div>
<p class="err" id="checkoutError" role="alert"></p>
<button type="submit" class="primary" id="placeBtn">Place order</button>
<div style="text-align:center"><button type="button" class="ghost" id="cartClose">Keep browsing</button></div>
</form>
</div></div>
<script type="application/json" id="menu-data">${jsonBlock({ slug: p.slug, base, leadMinutes: p.ordering.leadMinutes, fulfilment: mode, shippingCents, sections, cardCheck: cardCheck ? { publishableKey: cardCheck.publishableKey } : null,
    payment: payment ? {
      provider: payment.provider, tips: payment.tips, taxRateBps: payment.taxRateBps, captureOn: payment.captureOn, storeName: p.name,
      ...(payment.provider === 'stripe'
        ? { publishableKey: payment.client.publishableKey, stripeAccount: payment.client.stripeAccount }
        : payment.provider === 'clover'
          ? { apiAccessKey: payment.client.apiAccessKey, merchantId: payment.client.merchantId }
          : { applicationId: payment.client.applicationId, locationId: payment.client.locationId })
    } : null })}</script>
${cardCheck || (payment && payment.provider === 'stripe') ? '<script src="https://js.stripe.com/v3/"></script>' : ''}
${payment && payment.provider === 'square' ? `<script src="${payment.client.environment === 'production' ? 'https://web.squarecdn.com/v1/square.js' : 'https://sandbox.web.squarecdn.com/v1/square.js'}"></script>` : ''}
${payment && payment.provider === 'clover' ? `<script src="${payment.client.environment === 'production' ? 'https://checkout.clover.com/sdk.js' : 'https://checkout.sandbox.dev.clover.com/sdk.js'}"></script>` : ''}
<script src="/public/order-page.js" defer></script>` : ''}
</body></html>`;
}

/** The status page shell; public/order-status.js fills it from the order's token. */
function renderOrderStatusPage({ base = '', orderId }) {
  return `${head({ title: 'Your order', description: 'Where your order stands.', url: `${base}/o/${esc(orderId)}`, noindex: true })}
<body><div class="wrap">
<header class="head"><h1 id="storeName">Your order</h1><p class="meta" id="storeMeta"></p></header>
<div class="status" id="status" aria-live="polite"><p class="big">Loading…</p></div>
<p style="text-align:center"><button type="button" class="ghost danger" id="cancelBtn" hidden>Cancel this order</button></p>
<p style="text-align:center"><a id="again" href="${esc(base)}/" hidden>Order again</a></p>
<p class="err" id="statusError" role="alert"></p>
<footer>Powered by <b>FavCircles</b> · <a class="get" href="${APP_STORE_URL}">Get the app</a></footer>
</div>
<script type="application/json" id="status-data">${jsonBlock({ base, orderId })}</script>
<script src="/public/order-status.js" defer></script>
</body></html>`;
}

function renderNotFound({ base = '' } = {}) {
  return `${head({ title: 'This store isn’t on FavCircles yet', description: 'This store doesn’t have a FavCircles page yet.', url: `${base}/`, noindex: true })}
<body><div class="wrap"><header class="head"><h1>This store isn’t on FavCircles yet</h1>
<p class="meta">This store doesn’t have a FavCircles page, or the address has changed.</p>
<p class="lead">Run a store? <a href="https://favcircles.com/store-owners.html">Every store on FavCircles gets its own website</a>.</p></header>
<footer>Powered by <b>FavCircles</b> · <a class="get" href="${APP_STORE_URL}">Get the app</a></footer></div></body></html>`;
}

/**
 * A store whose Business ran out: its site is kept but not shown (Wes,
 * 2026-12-04). The name, where it is and how to call stay; the owner is told
 * how to bring the site back as they left it.
 */
function renderPausedPage({ name, address, phone }) {
  const mapsHref = address ? `https://maps.apple.com/?q=${encodeURIComponent(address)}` : null;
  return `${head({ title: `${name} · website coming soon`, description: `${name}'s website is coming soon.`, url: 'https://favcircles.com/store-owners.html', noindex: true })}
<body><div class="wrap"><header class="head"><h1>${esc(name)}</h1>
<p class="headline">This website is coming soon.</p>
${address ? `<p class="meta"><a href="${esc(mapsHref)}" target="_blank" rel="noopener">${esc(address)}</a></p>` : ''}
${phone ? `<p class="meta"><a href="tel:${esc(phone.replace(/[^+\d]/g, ''))}">${esc(phone)}</a></p>` : ''}
<div class="note" style="margin-top:22px"><b>Is this your store?</b><p>Your website, menu, rewards and customers are saved. Sign up for FavCircles Business again in the app (Me → My Storefront) and your site comes back exactly as you left it.</p></div>
<div class="actions"><a class="go" href="https://favcircles.com/store-owners.html">See FavCircles Business</a></div></header>
<footer>Powered by <b>FavCircles</b> · <a class="get" href="${APP_STORE_URL}">Get the app</a></footer></div></body></html>`;
}

/**
 * The app's card sheet (2026-12-05): Square's card form, alone, for an
 * order at a store that takes payment online. public/pay-sheet.js hands the
 * one-time token back to the app, which places the order with it.
 */
function renderPaySheet({ storeName, client, totalCents }) {
  // Stripe: the app made the held payment first and passes its secret in the
  // page's #fragment (never sent to the server); Stripe's Payment Element
  // (card, Apple Pay, Google Pay) confirms it on the store's account
  if (client.provider === 'stripe') return renderStripePaySheet({ storeName, client, totalCents });
  if (client.provider === 'clover') return renderCloverPaySheet({ storeName, client, totalCents });
  const sdk = client.environment === 'production' ? 'https://web.squarecdn.com/v1/square.js' : 'https://sandbox.web.squarecdn.com/v1/square.js';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><meta name="robots" content="noindex">
<title>Pay ${esc(storeName)}</title>
<style>:root{color-scheme:light dark}body{margin:0;padding:20px 16px;font:16px -apple-system,Helvetica,Arial,sans-serif;background:#fff;color:#111}
@media (prefers-color-scheme:dark){body{background:#000;color:#f2f2f2}}
h1{font-size:20px;margin:0 0 4px}p.sub{margin:0 0 18px;color:#888}
#sqApplePay{height:48px;border-radius:10px;-webkit-appearance:-apple-pay-button;-apple-pay-button-type:plain;-apple-pay-button-style:black;cursor:pointer;margin-bottom:14px}
button.pay{width:100%;height:50px;border:0;border-radius:12px;background:#2f80d1;color:#fff;font:600 17px -apple-system,Helvetica,sans-serif;margin-top:14px}button.pay:disabled{opacity:.5}
button.cancel{width:100%;background:none;border:0;color:#2f80d1;font:16px -apple-system,Helvetica,sans-serif;margin-top:10px;padding:10px}
.err{color:#c0392b;min-height:20px;margin:10px 0 0}</style></head><body>
<h1>Pay ${esc(storeName)}</h1><p class="sub">${esc(`$${(totalCents / 100).toFixed(2)}`)} · paid to the store through Square</p>
<div id="sqApplePay" hidden role="button" aria-label="Pay with Apple Pay"></div>
<div id="sqCard"></div>
<p class="err" id="payError" role="alert"></p>
<button class="pay" id="payBtn" disabled>Use this card</button>
<button class="cancel" id="payCancel" type="button">Cancel</button>
<script type="application/json" id="pay-data">${jsonBlock({ applicationId: client.applicationId, locationId: client.locationId, storeName, totalCents })}</script>
<script src="${sdk}"></script>
<script src="/public/pay-sheet.js" defer></script>
</body></html>`;
}

function renderCloverPaySheet({ storeName, client, totalCents }) {
  const sdk = client.environment === 'production' ? 'https://checkout.clover.com/sdk.js' : 'https://checkout.sandbox.dev.clover.com/sdk.js';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><meta name="robots" content="noindex">
<title>Pay ${esc(storeName)}</title>
<style>:root{color-scheme:light dark}body{margin:0;padding:20px 16px;font:16px -apple-system,Helvetica,Arial,sans-serif;background:#fff;color:#111}
@media (prefers-color-scheme:dark){body{background:#000;color:#f2f2f2}}
h1{font-size:20px;margin:0 0 4px}p.sub{margin:0 0 18px;color:#888}
.cloverField{height:44px;border:1px solid #ccc;border-radius:10px;padding:0 10px;margin-top:8px;background:#fff}.cloverSplit{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}
button.pay{width:100%;height:50px;border:0;border-radius:12px;background:#2f80d1;color:#fff;font:600 17px -apple-system,Helvetica,sans-serif;margin-top:16px}button.pay:disabled{opacity:.5}
button.cancel{width:100%;background:none;border:0;color:#2f80d1;font:16px -apple-system,Helvetica,sans-serif;margin-top:10px;padding:10px}
.err{color:#c0392b;min-height:20px;margin:10px 0 0}</style></head><body>
<h1>Pay ${esc(storeName)}</h1><p class="sub">${esc(`$${(totalCents / 100).toFixed(2)}`)} · paid to the store through Clover</p>
<div class="cloverRow"><div id="cloverNumber" class="cloverField"></div></div>
<div class="cloverRow cloverSplit"><div id="cloverDate" class="cloverField"></div><div id="cloverCvv" class="cloverField"></div><div id="cloverZip" class="cloverField"></div></div>
<p class="err" id="payError" role="alert"></p>
<button class="pay" id="payBtn" disabled>Use this card</button>
<button class="cancel" id="payCancel" type="button">Cancel</button>
<script type="application/json" id="pay-data">${jsonBlock({ provider: 'clover', apiAccessKey: client.apiAccessKey, merchantId: client.merchantId, storeName, totalCents })}</script>
<script src="${sdk}"></script>
<script src="/public/pay-sheet.js" defer></script>
</body></html>`;
}

function renderStripePaySheet({ storeName, client, totalCents }) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><meta name="robots" content="noindex">
<title>Pay ${esc(storeName)}</title>
<style>:root{color-scheme:light dark}body{margin:0;padding:20px 16px;font:16px -apple-system,Helvetica,Arial,sans-serif;background:#fff;color:#111}
@media (prefers-color-scheme:dark){body{background:#000;color:#f2f2f2}}
h1{font-size:20px;margin:0 0 4px}p.sub{margin:0 0 18px;color:#888}
button.pay{width:100%;height:50px;border:0;border-radius:12px;background:#2f80d1;color:#fff;font:600 17px -apple-system,Helvetica,sans-serif;margin-top:16px}button.pay:disabled{opacity:.5}
button.cancel{width:100%;background:none;border:0;color:#2f80d1;font:16px -apple-system,Helvetica,sans-serif;margin-top:10px;padding:10px}
.err{color:#c0392b;min-height:20px;margin:10px 0 0}</style></head><body>
<h1>Pay ${esc(storeName)}</h1><p class="sub">${esc(`$${(totalCents / 100).toFixed(2)}`)} · paid to the store through Stripe</p>
<div id="stripePay"></div>
<p class="err" id="payError" role="alert"></p>
<button class="pay" id="payBtn" disabled>Use this card</button>
<button class="cancel" id="payCancel" type="button">Cancel</button>
<script type="application/json" id="pay-data">${jsonBlock({ provider: 'stripe', publishableKey: client.publishableKey, stripeAccount: client.stripeAccount, storeName, totalCents })}</script>
<script src="https://js.stripe.com/v3/"></script>
<script src="/public/pay-sheet.js" defer></script>
</body></html>`;
}

module.exports = { renderPausedPage, renderOrderPage, renderOrderStatusPage, renderNotFound, renderPaySheet, priceText };
