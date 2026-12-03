#!/usr/bin/env node
// Builds one share page per video from website/watch/videos.json.
// usage: node website/tools/build-watch-pages.js
//
// Wes, 2026-12-03: a shared video "comes across generic for FavCircles only.
// It should have the preface of what the video is", for these videos and
// every future one. Every Share button on watch.html sent watch.html#<id>,
// and link previews ignore the #, so all of them showed the Watch page's
// card. Now each video has favcircles.com/watch/<id>.html whose preview tags
// (title, description, a 1200x630 card image with the video's own title and
// length) are about that video, and the Share button sends that link alone
// (one bubble; the card says what it is).
//
// Writes, for every video without its own `page`:
//   favcircles.com/watch/<id>.html      the page (player, words, More videos)
//   favcircles.com/watch/<id>-card.jpg  the preview image (rendered with Chrome)
// and rewrites every Share button on watch.html to its video's link.
// Fails if a Share button on watch.html belongs to a video not in videos.json,
// so a new video can't go up with a generic card.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { menuHTML, footerHTML, ACTIVE_STYLE } = require('./site-chrome');

const root = path.resolve(__dirname, '..');
const site = path.join(root, 'favcircles.com');
const SITE = 'https://favcircles.com';
const APP_STORE = 'https://apps.apple.com/us/app/favcircles/id6746807095';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const { videos } = JSON.parse(fs.readFileSync(path.join(root, 'watch/videos.json'), 'utf8'));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const shareUrl = (v) => `${SITE}${v.page || `/watch/${v.id}.html`}`;
const minutes = (d) => (d.startsWith('0:') ? `${Number(d.split(':')[1])} sec` : d);

// --- watch.html: every Share button sends its video's own page -------------
const watchPath = path.join(site, 'watch.html');
let watch = fs.readFileSync(watchPath, 'utf8');
const byId = Object.fromEntries(videos.map((v) => [v.id, v]));
const missing = [];
// A Share button belongs to the nearest card/band above it with an id
watch = watch.replace(/(<div class="(?:card[^"]*|band)" id="([a-z0-9-]+)">[\s\S]*?)<button class="share-btn" type="button"[\s\S]*?>([^<]*)<\/button>/g,
  (all, before, id, label) => {
    const v = byId[id];
    if (!v) { missing.push(id); return all; }
    return `${before}<button class="share-btn" type="button"\n                        data-share-title="${esc(`${v.title} · FavCircles video`)}"\n                        data-share-url="${shareUrl(v)}">${label}</button>`;
  });
if (missing.length) {
  console.error(`✗ watch.html has videos missing from website/watch/videos.json: ${missing.join(', ')}`);
  process.exit(1);
}
// The button shares the link only: the card names the video
watch = watch.replace(/\n\s*text: btn\.getAttribute\('data-share-text'\),?/, '');
fs.writeFileSync(watchPath, watch);

// --- one page + preview card per video --------------------------------------
fs.mkdirSync(path.join(site, 'watch'), { recursive: true });
// The page borrows watch.html's head styles, header and footer
const head = watch.slice(0, watch.indexOf('<main'));
const tail = watch.slice(watch.indexOf('</main>'));

const CARD_HTML = (v, poster) => `<!doctype html><meta charset=utf8><style>
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:1200px;height:630px;overflow:hidden;font-family:-apple-system,"SF Pro Display","Helvetica Neue",Arial,sans-serif}
body{background:linear-gradient(135deg,#0E2A47,#1d4f7d);display:flex;align-items:center;gap:56px;padding:0 64px;color:#fff}
.p{flex:none;border-radius:28px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.5);border:3px solid rgba(255,255,255,.15)}
.p img{max-height:540px;max-width:520px;display:block}
.w{flex:1;min-width:0}
.pill{display:inline-flex;align-items:center;gap:12px;background:#4FD1C5;color:#0E2A47;font-weight:800;font-size:30px;padding:12px 26px;border-radius:999px}
h1{font-size:${v.title.length > 30 ? 60 : 70}px;line-height:1.08;font-weight:800;margin:30px 0 22px;letter-spacing:-1px}
p{font-size:28px;line-height:1.35;opacity:.9}
.b{margin-top:34px;font-size:34px;font-weight:800}.b span{color:#4FD1C5}
</style><div class=p><img src="${poster}"></div><div class=w><div class=pill>&#9654; ${esc(minutes(v.duration))} video</div>
<h1>${esc(v.title)}</h1><p>${esc(v.description)}</p><div class=b><span>Fav</span>Circles</div></div>`;

function renderCard(v, out) {
  const tmp = path.join(require('os').tmpdir(), `watch-card-${v.id}`);
  fs.mkdirSync(tmp, { recursive: true });
  const poster = path.join(site, v.poster);
  fs.writeFileSync(path.join(tmp, 'card.html'), CARD_HTML(v, `file://${poster}`));
  execFileSync(CHROME, ['--headless', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
    `--screenshot=${path.join(tmp, 'card.png')}`, '--window-size=1200,630', `file://${path.join(tmp, 'card.html')}`],
  { stdio: 'ignore' });
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '85', path.join(tmp, 'card.png'), '--out', out], { stdio: 'ignore' });
}

function pageHTML(v) {
  const url = shareUrl(v);
  const card = `${SITE}/watch/${v.id}-card.jpg`;
  const title = `${v.title} · FavCircles video`;
  const meta = `    <title>${esc(title)}</title>
    <meta name="description" content="${esc(v.description)}">
    <meta property="og:type" content="video.other">
    <meta property="og:site_name" content="FavCircles">
    <meta property="og:title" content="${esc(v.title)}">
    <meta property="og:description" content="${esc(`${minutes(v.duration)} video. ${v.description}`)}">
    <meta property="og:url" content="${url}">
    <meta property="og:image" content="${card}">
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta property="og:video" content="${SITE}${v.video}">
    <meta property="og:video:type" content="video/mp4">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${esc(v.title)}">
    <meta name="twitter:description" content="${esc(v.description)}">
    <meta name="twitter:image" content="${card}">
    <link rel="canonical" href="${url}">`;
  const top = head
    .replace(/\s*<title>[\s\S]*?<\/title>/, '')
    .replace(/\s*<meta (?:name="description"|property="og:[^"]*"|name="twitter:[^"]*")[^>]*>/g, '')
    .replace(/\s*<link rel="canonical"[^>]*>/g, '')
    .replace(/(<meta name="viewport"[^>]*>)/, `$1\n${meta}`)
    .replace(/<ul class="nav-links">[\s\S]*?<\/ul>/, menuHTML('/watch.html'));
  return `${top}<main class="container">
        <div class="band" id="${esc(v.id)}">
            <h2>${esc(v.title)} <span class="duration">${esc(minutes(v.duration))}</span></h2>
            <p>${esc(v.description)}</p>
            <video src="${esc(v.video)}" poster="${esc(v.poster)}" controls playsinline preload="metadata"
                   style="max-height:80vh;width:auto;max-width:100%;display:block;margin:0 auto"></video>
            <div class="video-actions">
                <a class="more" href="/watch.html">More videos →</a>
                <button class="share-btn" type="button"
                        data-share-title="${esc(title)}"
                        data-share-url="${url}">↗&nbsp; Share this video</button>
            </div>
        </div>
        <section class="cta-band">
            <h2>Get FavCircles</h2>
            <p>Your favorite places, and your friends', on one map. Free.</p>
            <div class="get-buttons">
            <a href="${APP_STORE}" target="_blank" rel="noopener" class="store-badge">
                <span class="icon">&#63743;</span>
                <span><span class="label">Download free on the</span><br><span class="store">App Store</span></span>
            </a>
            <a href="https://app.favcircles.com" class="store-badge web-badge">
                <span class="icon" aria-hidden="true">&#127760;</span>
                <span><span class="label">On Android or a computer?</span><br><span class="store">Open in your browser</span></span>
            </a>
            </div>
        </section>
    ${tail}`.replace(/<footer>[\s\S]*?<\/footer>/, footerHTML()).replace(ACTIVE_STYLE, '') .replace('</head>', `${ACTIVE_STYLE}\n</head>`);
}

for (const v of videos) {
  if (!fs.existsSync(path.join(site, v.poster))) { console.error(`✗ ${v.id}: poster ${v.poster} is not in favcircles.com/`); process.exit(1); }
  if (v.page) { console.log(`• ${v.id}: shares ${v.page} (its own page)`); continue; }
  fs.writeFileSync(path.join(site, 'watch', `${v.id}.html`), pageHTML(v));
  renderCard(v, path.join(site, 'watch', `${v.id}-card.jpg`));
  console.log(`✓ ${v.id}: watch/${v.id}.html + card`);
}
