// Per-store App Clip cards. The generic "/s" advanced experience (set up by
// hand in App Store Connect) is what a scan shows when nothing more specific
// matches. This service gives each enrolled store its own experiences, one
// per code URL (register: earn points; window: save the spot), with the
// store's name, its points, and its cover photo on the card. iOS picks the
// most specific matching URL, so these win over the generic card.
//
// The card is static per experience (Apple bakes it at creation), so it can
// be specific to the store, never to the person scanning. Someone with the
// app installed still gets the store's own card; Open then lands on the
// store page in the full app.
//
// Record on the venue: appClipExperiences.{register|window} =
//   { id, imageId, link, title, subtitle, fingerprint, syncedAt, status }
// The fingerprint (name · points · cover · code) makes syncs idempotent.

const crypto = require('crypto');
const sharp = require('sharp');
const asc = require('./appStoreConnect/ascClient');
const rewardService = require('./rewardService');
const { getFirestore } = require('../config/firebase');
const { STICKER_COLLECTIONS } = require('../models/StickerModels');
const placePhotos = require('./placePhotoService');
const rewardProgress = require('./rewardProgress');

const APP_BUNDLE_ID = 'com.favcircles.circles';
// 'points': the store's points stickers, /s/<windowCode>/p (2026-12-05),
// published only for a store that has one
const KINDS = ['register', 'window', 'points'];
// App Store Connect's limits for the card copy
const TITLE_MAX = 30;
const SUBTITLE_MAX = 56;
const W = 1800;
const H = 1200;
// Bump when the header's look changes: every store's card republishes over
// the next nightly runs (the picture alone, so no new text review).
const HEADER_VERSION = 3;
const SANS = "'DejaVu Sans', -apple-system, Helvetica, Arial, sans-serif";
// The generic card's headline, in the window stickers' and coasters' serif.
// Gelasio (assets/fonts, installed by the Dockerfile) is Georgia's open twin.
const SERIF = "Gelasio, Georgia, 'DejaVu Serif', serif";

// Apple's required businessCategory for an advanced experience, from the
// store's own category. Food is the common case; anything unknown is a shop.
// Whole words only (2026-11-21: "Catawba River Outfitters" matched /cat/ and
// Apple refused the card; "Carolina" would be a car shop, "dinner" an inn).
// Values are Apple's own list: PET_SERVICES, never PETS.
const BUSINESS_CATEGORY = [
  [/\b(restaurant|cafe|coffee|bar|pub|bakery|food|drink|brew|brewery|brewing|winery|pizza|pizzeria|diner|tavern|grill|deli|dessert|ice ?cream|tea|steak|steakhouse|kitchen|bistro|eatery|taco|sushi|bbq|barbecue)s?\b/i, 'FOOD_AND_DRINK'],
  [/\b(grocery|groceries|market)s?\b/i, 'GROCERY'],
  [/\b(gym|fitness|yoga|pilates|crossfit|climb|climbing)s?\b/i, 'FITNESS'],
  [/\b(hotel|inn|lodge|lodging|travel|resort|hostel)s?\b/i, 'HOTEL_AND_TRAVEL'],
  [/\b(salon|spa|beauty|barber|barbershop|nail|tattoo)s?\b/i, 'BEAUTY'],
  [/\b(health|medical|clinic|dental|dentist|pharmacy|doctor|vet|veterinary)s?\b/i, 'HEALTH_AND_MEDICAL'],
  [/\b(pet|dog|cat|groomer|grooming)s?\b/i, 'PET_SERVICES'],
  [/\b(entertainment|theater|theatre|cinema|museum|arcade|bowling|golf|park)s?\b/i, 'ENTERTAINMENT'],
  [/\b(music|record|concert|venue)s?\b/i, 'MUSIC'],
  [/\b(book|bookstore|bookshop)s?\b/i, 'BOOKS'],
  [/\b(bike|bicycle|cycle|cycling)s?\b/i, 'BIKES'],
  [/\b(auto|automotive|car|tire|mechanic)s?\b/i, 'AUTOMOTIVE'],
  [/\b(gas|fuel)s?\b/i, 'GAS'],
  [/\b(education|school|tutor|tutoring|class)s?\b/i, 'EDUCATION'],
  [/\b(service|repair|cleaner|cleaning|law|lawyer|accountant|accounting|agency|office)s?\b/i, 'PROFESSIONAL_SERVICES']
];
function businessCategoryFor(venue) {
  const text = [venue.category, venue.placeName, venue.venueName].filter(Boolean).join(' ');
  const hit = BUSINESS_CATEGORY.find(([re]) => re.test(text));
  return hit ? hit[1] : 'SHOPPING';
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// --- copy -----------------------------------------------------------------

const clip = (s, max) => {
  const text = String(s || '').trim().replace(/\s+/g, ' ');
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
};

/// Title: the store's name. Subtitle: what scanning does here.
// `live`: the store's loyalty program runs (claimed, owner on Business). A
// register card before that is the store's own card without the points
// promise (Wes, 2026-10-29: every code gets the store's card; the generic
// one is only for codes no store owns), and it republishes with the points
// the night loyalty goes live.
function copyFor(venue, kind, { live = true } = {}) {
  // Each line says something new (Wes, 2026-10-30): the picture carries the
  // hook, the title the store's name, the subtitle why to keep it; FavCircles
  // itself only in Apple's "Powered by" row. `hook` is the picture's two
  // serif lines, `lead` an optional line under them.
  // The line beside Apple's Open button says what to do (Wes, 2026-12-08:
  // "The card already says save it to your map. The smaller message next to
  // the open button should say something like tap open to continue"; from
  // the mock-ups he picked "the it's free one", then: "Actually I don't like
  // the it's free. It should say, tap open to connect with us.").
  const subtitle = 'Tap Open to connect with us.';
  // A store's own card leads with its name, big, in the picture (Wes,
  // 2026-12-08: Apple's title under the picture is small and can't be made
  // larger; "I love the big name followed by Love it here, Save us on your
  // map"). `name` in the copy is that line; the JOINUS card has none.
  const saveUs = ['Love it here?', 'Save us on your map!'];
  // A store setup code's own card (Wes, 2026-12-16: the owner he wrote to
  // got "Saw it on their phone? Save it."): greets the owner, the store's
  // name big over its photo
  if (venue.ownerSetup) {
    const first = String(venue.ownerSetup.firstName || '').trim();
    const named = `${first}, your store is here`;
    const store = String(venue.venueName || '').trim();
    // Never "see who saves your store": the app is new and few have yet
    // (Wes, 2026-12-17: "something else like turn your regulars into your
    // best marketing")
    return {
      title: first && named.length <= TITLE_MAX ? named : 'Your store is on FavCircles',
      subtitle: 'Turn your regulars into your best marketing.',
      name: clip(store || 'Your store', TITLE_MAX),
      hook: ['Your store.', 'Your regulars.'],
      lead: null
    };
  }
  // Scan Action QRs (/q/<code>): every kind shares one card (a place, a
  // list, a store setup, a friend coin), so it says what FavCircles is and
  // never assumes how the code arrived (Wes, 2026-12-16: "Why does it say
  // saw it on their phone?"). His words for any code: the generic card's.
  if (venue.scanActions) {
    return {
      title: 'FavCircles',
      subtitle: 'Save your favorite places and share them with others.',
      hook: ['Build your', 'personal map!'],
      hookSize: 128,
      lead: null
    };
  }
  // A friend's own card or QR (/connect/<userId>, 2026-12-03): the scanner
  // joins, is connected to them, and is shown their map
  if (venue.friendInvite) {
    return {
      title: 'See your friend\u2019s map',
      subtitle: 'Join FavCircles and connect in one tap.',
      hook: ['Their favorite', 'places?', 'Connect.'],
      lead: null
    };
  }
  // The generic "Join FavCircles" code (coasters, anything not one store's;
  // Wes, 2026-11-07: NFC stickers on any collateral, coasters, flyers)
  if (venue.genericJoin) {
    // Wes, 2026-11-21: the picture says the stores' line, "Love it here? Save
    // us!"; the words under it are his sentence "Never forget your favorite
    // places. Join us on FavCircles." split to Apple's 30/56-character title
    // and subtitle. The title is also the camera's pill right after a scan.
    // Wes, 2026-12-10: "it should say save us on your map, not just save us"
    // and only "FavCircles" beside the Open button, the line under it as was
    // Wes, 2026-12-16: "Love it here?" doesn't fit a code that isn't at one
    // place ("we don't know where here is"); his words instead: "Save your
    // favorite places and share with others. Build your personal map."
    return {
      title: 'FavCircles',
      subtitle: 'Save your favorite places and share them with others.',
      hook: ['Build your', 'personal map!'],
      // A notch under the usual 150 so "map!" clears the gold pin
      hookSize: 128,
      lead: null
    };
  }
  const title = clip(venue.venueName || 'This store', TITLE_MAX);
  if (kind === 'register' && live) {
    const points = rewardService.effectiveEarnRate(venue);
    // The store's first reward rides in the picture, never the words: owners
    // edit offers often and a picture change needs no new words.
    const first = rewardProgress.firstReward(venue.offers);
    return {
      title,
      subtitle,
      hook: [`Earn ${points} points`, 'every visit.'],
      lead: first ? clip(rewardProgress.firstRewardLine(first), 44) : null
    };
  }
  // A points sticker or Favvy at the counter (Wes, 2026-12-05): one card for
  // a first visit and every visit after — save us, and earn points. Before
  // the store's points are live, it's the window card's words.
  if (kind === 'points' && live) {
    return { title, subtitle,
      name: title, hook: ['Love it here?', 'Save us. Earn points!'], lead: null };
  }
  // The window sticker, and the register code before loyalty is live
  return { title, subtitle, name: title, hook: saveUs, lead: null };
}

// --- the header image ---------------------------------------------------

// Word-wraps the store name into at most `maxLines` lines for a given width,
// using a crude average glyph width (DejaVu Sans Bold ≈ 0.6 em).
function wrapName(name, fontSize, maxWidth, maxLines) {
  const perLine = Math.max(8, Math.floor(maxWidth / (fontSize * 0.6)));
  const words = String(name).split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > perLine && line) { lines.push(line); line = word; } else { line = next; }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    // Words were dropped: the last line says so
    const kept = lines.slice(0, maxLines);
    const last = kept[maxLines - 1];
    kept[maxLines - 1] = clip(`${last}…`, perLine);
    return kept;
  }
  return lines;
}

async function coverBuffer(coverUrl) {
  if (!coverUrl) return null;
  try {
    const res = await fetch(coverUrl, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return await sharp(buf).resize(W, H, { fit: 'cover', position: 'attention' }).jpeg().toBuffer();
  } catch (error) {
    console.warn('⚠️ App Clip header: cover photo unavailable, drawing without it:', error.message);
    return null;
  }
}

// A street map drawn faintly behind the generic card: a skewed grid with two
// avenues. Seeded, so every render is the same picture.
function streetGridSVG(opacity) {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const lines = [];
  for (let x = -200; x < W + 200; x += 70 + rnd() * 60) lines.push(`M${x},-50 L${x + 260},${H + 50}`);
  for (let y = -100; y < H + 200; y += 60 + rnd() * 70) lines.push(`M-50,${y} L${W + 50},${y - 220}`);
  return `<g stroke="#ffffff" stroke-opacity="${opacity}" fill="none">
    <path d="${lines.join(' ')}" stroke-width="3"/>
    <path d="M-50,760 L${W + 50},300" stroke-width="12"/>
    <path d="M520,-50 L900,${H + 50}" stroke-width="12"/>
  </g>`;
}

const mapPin = (x, y, scale, color) => `<g transform="translate(${x},${y}) scale(${scale})">
    <path d="M0,-60 C-33,-60 -50,-35 -50,-12 C-50,20 0,60 0,60 C0,60 50,20 50,-12 C50,-35 33,-60 0,-60 Z" fill="${color}"/>
    <circle cx="0" cy="-14" r="17" fill="#15171C"/></g>`;

// The hook in the App Clip cards' serif: white first line, gold second, and
// an optional lead under a rule. Vertically centred either way.
/** Pure: the hook's font size for its longest line (150 unless it would run past ~1610 px) */
const hookFontSize = (longest) => (longest * 79 > 1480 ? Math.floor((150 * 1480) / (longest * 79)) : 150);

/** Pure: the store's name as the picture's big line: one line up to 200 px, or two when it's long. */
function nameLines(name) {
  const fit = (longest, max) => Math.min(max, Math.floor(1500 / (Math.max(1, longest) * 0.56)));
  const one = fit(String(name).length, 200);
  if (one >= 120) return { lines: [String(name)], size: one };
  const lines = wrapName(name, 150, 1500 * (0.6 / 0.56), 2);
  return { lines, size: fit(Math.max(...lines.map((l) => l.length)), 170) };
}

function hookSVG(copy) {
  // A store's card: its name in white, big; the ask and answer in gold under it
  if (copy.name) {
    const { lines, size } = nameLines(copy.name);
    const [ask, answer] = copy.hook;
    const small = Math.min(112, hookFontSize(Math.max(ask.length, answer.length)));
    const gap = Math.round(size * 1.08);
    const height = lines.length * gap + 40 + small * 2.25;
    let y = Math.round((H - height) / 2 + size * 0.8);
    const out = lines.map((line, i) =>
      `<text x="130" y="${y + i * gap}" font-family="${SERIF}" font-weight="bold" font-size="${size}" fill="#ffffff">${esc(line)}</text>`);
    y += (lines.length - 1) * gap + 40 + Math.round(small * 1.15);
    out.push(`<text x="130" y="${y}" font-family="${SERIF}" font-weight="bold" font-size="${small}" fill="#F6C945">${esc(ask)}</text>`);
    out.push(`<text x="130" y="${y + Math.round(small * 1.25)}" font-family="${SERIF}" font-weight="bold" font-size="${small}" fill="#F6C945">${esc(answer)}</text>`);
    return out.join('\n  ');
  }
  // Three lines (the generic card): two white, the last in gold, smaller
  if (copy.hook.length === 3) {
    const [one, two, gold] = copy.hook;
    // goldLines 2: the last two lines gold ("Save us on / your map!")
    const second = copy.goldLines === 2 ? '#F6C945' : '#ffffff';
    return `<text x="130" y="430" font-family="${SERIF}" font-weight="bold" font-size="128" fill="#ffffff">${esc(one)}</text>
  <text x="130" y="590" font-family="${SERIF}" font-weight="bold" font-size="128" fill="${second}">${esc(two)}</text>
  <text x="130" y="${copy.goldLines === 2 ? 750 : 780}" font-family="${SERIF}" font-weight="bold" font-size="${copy.goldLines === 2 ? 128 : 140}" fill="#F6C945">${esc(gold)}</text>`;
  }
  const [ask, answer] = copy.hook;
  const top = copy.lead ? 470 : 540;
  // A long line ("Save us. Earn points!") shrinks to stay inside the picture;
  // the usual short ones keep 150 (about 79 px a character at that size)
  const size = copy.hookSize || hookFontSize(Math.max(ask.length, answer.length));
  return `<text x="130" y="${top}" font-family="${SERIF}" font-weight="bold" font-size="${size}" fill="#ffffff">${esc(ask)}</text>
  <text x="130" y="${top + 180}" font-family="${SERIF}" font-weight="bold" font-size="${size}" fill="#F6C945">${esc(answer)}</text>${copy.lead ? `
  <path d="M130,${top + 270} H560" stroke="#ffffff" stroke-opacity="0.5" stroke-width="2"/>
  <text x="130" y="${top + 360}" font-family="${SANS}" font-size="56" fill="#ffffff" fill-opacity="0.88">${esc(copy.lead)}</text>` : ''}`;
}

const charcoalSVG = `<defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2E333B"/><stop offset="1" stop-color="#111317"/></linearGradient>
    <radialGradient id="glow" cx="0.78" cy="0.42" r="0.6"><stop offset="0" stop-color="#3182CE" stop-opacity="0.18"/><stop offset="1" stop-color="#3182CE" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#g)"/>
  ${streetGridSVG(0.045)}
  <rect width="${W}" height="${H}" fill="url(#glow)"/>`;

/// 1800×1200 JPEG. The generic card: charcoal like the window stickers and
/// coasters, a faint street map, the hook, and a route through three saved
/// spots on the right (clear of Apple's close button in the corner). A
/// store's card: its cover photo filling the card, bright, lightly shaded on
/// the left with a soft shadow under the hook (Wes, 2026-10-31), or the
/// charcoal map when it has no photo. A store's window and points cards
/// lead with its name (2026-12-08); the register card's picture is its points.
async function headerImagePNG(venue, kind, coverUrl, { live = true } = {}) {
  const copy = copyFor(venue, kind, { live });
  const route = `<path d="M1080,1010 C1200,900 1150,760 1290,690 S1460,520 1560,430" fill="none" stroke="#ffffff" stroke-opacity="0.45" stroke-width="4" stroke-dasharray="16 14" stroke-linecap="round"/>
  ${mapPin(1080, 1000, 0.9, '#C8442F')}${mapPin(1300, 680, 0.9, '#D9A62E')}${mapPin(1560, 420, 1.15, '#6A8F3C')}`;
  const cover = venue.genericJoin ? null : await coverBuffer(coverUrl);
  const backdrop = cover
    ? `<defs><linearGradient id="shade" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#111317" stop-opacity="0.62"/><stop offset="0.6" stop-color="#111317" stop-opacity="0.18"/><stop offset="1" stop-color="#111317" stop-opacity="0"/>
    </linearGradient>
    <filter id="lift" x="-10%" y="-30%" width="120%" height="160%"><feDropShadow dx="0" dy="4" stdDeviation="14" flood-color="#000" flood-opacity="0.75"/></filter></defs>
  <rect width="${W}" height="${H}" fill="url(#shade)"/>`
    : `${charcoalSVG}
  ${venue.genericJoin ? route : ''}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${backdrop}
  <g${cover ? ' filter="url(#lift)"' : ''}>${hookSVG(copy)}</g>
</svg>`;
  const base = cover ? sharp(cover) : sharp({ create: { width: W, height: H, channels: 3, background: '#1B1E24' } });
  return base.composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 88 }).toBuffer();
}

// --- App Store Connect ----------------------------------------------------

let cachedClipId = null;
async function clipId() {
  if (cachedClipId) return cachedClipId;
  const apps = await asc.get(`/apps?filter[bundleId]=${APP_BUNDLE_ID}&fields[apps]=bundleId`);
  const app = apps.data && apps.data[0];
  if (!app) throw new Error('App Store Connect: app not found');
  const clips = await asc.get(`/apps/${app.id}/appClips`);
  const clip = clips.data && clips.data[0];
  if (!clip) throw new Error('App Store Connect: the app has no App Clip');
  cachedClipId = clip.id;
  return cachedClipId;
}

async function uploadHeaderImage(png, fileName) {
  const reserved = await asc.post('/appClipAdvancedExperienceImages', {
    data: { type: 'appClipAdvancedExperienceImages', attributes: { fileName, fileSize: png.length } }
  });
  const image = reserved.data;
  const upload = await asc.uploadOperations(image.attributes.uploadOperations || [], png);
  if (upload.existingId) return upload.existingId;   // these exact bytes were uploaded before
  await asc.patch(`/appClipAdvancedExperienceImages/${image.id}`, {
    data: {
      type: 'appClipAdvancedExperienceImages',
      id: image.id,
      attributes: { uploaded: true, sourceFileChecksum: crypto.createHash('md5').update(png).digest('hex') }
    }
  });
  return image.id;
}

// An inline-created localization is named by a placeholder that the
// relationship repeats; Apple assigns the real id. ('EN' is refused as an
// invalid id, and '${new-localization}' as an unknown relationship.)
const LOC_PLACEHOLDER = '${new-localization-en}';

async function createExperience({ link, title, subtitle, imageId, businessCategory }) {
  const created = await asc.post('/appClipAdvancedExperiences', {
    data: {
      type: 'appClipAdvancedExperiences',
      attributes: { link, defaultLanguage: 'EN', action: 'OPEN', isPoweredBy: true, businessCategory },
      relationships: {
        appClip: { data: { type: 'appClips', id: await clipId() } },
        headerImage: { data: { type: 'appClipAdvancedExperienceImages', id: imageId } },
        localizations: { data: [{ type: 'appClipAdvancedExperienceLocalizations', id: LOC_PLACEHOLDER }] }
      }
    },
    included: [{
      type: 'appClipAdvancedExperienceLocalizations',
      id: LOC_PLACEHOLDER,
      attributes: { language: 'EN', title, subtitle }
    }]
  });
  return created.data;
}

/// Apple refuses a second experience for a link, and a single GET by id is
/// not always answered for a fresh one, so the clip's list is the lookup.
async function findExperienceByLink(link) {
  let path = `/appClips/${await clipId()}/appClipAdvancedExperiences?limit=200`;
  while (path) {
    const page = await asc.get(path);
    // A retired card for the link still counts: Apple blocks a second one,
    // and it can be brought back (removed: false) and edited
    const forLink = (page.data || []).filter((e) => e.attributes.link === link);
    const hit = forLink.find((e) => e.attributes.status !== 'REMOVED') || forLink[0];
    if (hit) {
      // The words from the card itself: the list's included localizations
      // don't line up with its cards (every card read as one store's words)
      const one = await asc.get(`/appClipAdvancedExperiences/${hit.id}?include=localizations`);
      const loc = (one.included || []).find((i) => i.type === 'appClipAdvancedExperienceLocalizations');
      return { id: hit.id, status: hit.attributes.status, title: loc?.attributes?.title, subtitle: loc?.attributes?.subtitle };
    }
    path = page.links && page.links.next ? page.links.next : null;
  }
  return null;
}

/// New words on an existing card, in place: a new localization replaces the
/// old one (2026-10-29: Apple accepts this; retiring the card and creating a
/// new one for the same link does not, and a new card takes hours to show).
/// A retired card is brought back into service first.
async function updateExperienceWords({ id, title, subtitle }) {
  const patch = () => asc.patch(`/appClipAdvancedExperiences/${id}`, {
    data: {
      type: 'appClipAdvancedExperiences',
      id,
      relationships: { localizations: { data: [{ type: 'appClipAdvancedExperienceLocalizations', id: LOC_PLACEHOLDER }] } }
    },
    included: [{ type: 'appClipAdvancedExperienceLocalizations', id: LOC_PLACEHOLDER, attributes: { language: 'EN', title, subtitle } }]
  });
  try {
    await patch();
  } catch (error) {
    // Already says this: nothing to do
    if (/no change to the original/i.test(error.message)) return;
    if (!/no longer active|removed/i.test(error.message)) throw error;
    await asc.patch(`/appClipAdvancedExperiences/${id}`, {
      data: { type: 'appClipAdvancedExperiences', id, attributes: { removed: false } }
    });
    await patch();
  }
}

/// Only the picture of a card is set here; words go through updateExperienceWords.
async function updateExperienceImage({ id, imageId, status }) {
  try {
    const updated = await asc.patch(`/appClipAdvancedExperiences/${id}`, {
      data: {
        type: 'appClipAdvancedExperiences',
        id,
        attributes: { action: 'OPEN', isPoweredBy: true },
        relationships: { headerImage: { data: { type: 'appClipAdvancedExperienceImages', id: imageId } } }
      }
    });
    return updated.data;
  } catch (error) {
    // Same picture as before (Apple keeps one copy per image): nothing to do
    if (/no change to the original/i.test(error.message)) return { id, attributes: { status: status || 'RECEIVED' } };
    throw error;
  }
}

/// Apple has no delete for experiences; `removed` takes one out of service.
async function removeExperience(id) {
  await asc.patch(`/appClipAdvancedExperiences/${id}`, {
    data: { type: 'appClipAdvancedExperiences', id, attributes: { removed: true } }
  });
}

// --- the sync -------------------------------------------------------------

const coverUrlFor = (venue) => placePhotos.venueCoverUrl(venue);

/// The card as iOS draws it after a scan — picture, title, subtitle, Open —
/// as a 900 px JPEG: a store sees its own card in a follow-up email
/// (GET /app/clip-card/<code>.jpg, Wes 2026-11-07).
async function cardPreviewJPEG(venue, kind = 'window', { width = 900 } = {}) {
  const { title, subtitle } = copyFor(venue, kind);
  const header = await headerImagePNG(venue, kind, await coverUrlFor(venue));
  const CW = 1200;
  const HH = 800; // the 3:2 header at card width
  const PANEL = 300;
  const top = await sharp(header).resize(CW, HH).png().toBuffer();
  const panel = `<svg xmlns="http://www.w3.org/2000/svg" width="${CW}" height="${PANEL}">
    <rect width="${CW}" height="${PANEL}" fill="#ffffff"/>
    <text x="56" y="96" font-family="${SANS}" font-weight="bold" font-size="54" fill="#111111">${esc(title)}</text>
    <text x="56" y="160" font-family="${SANS}" font-size="38" fill="#6b6b70">${esc(subtitle)}</text>
    <rect x="56" y="200" width="${CW - 112}" height="76" rx="38" fill="#0A84FF"/>
    <text x="${CW / 2}" y="251" text-anchor="middle" font-family="${SANS}" font-weight="bold" font-size="38" fill="#ffffff">Open</text>
  </svg>`;
  const rounded = Buffer.from(`<svg width="${CW}" height="${HH + PANEL}"><rect width="${CW}" height="${HH + PANEL}" rx="48" fill="#fff"/></svg>`);
  const card = await sharp({ create: { width: CW, height: HH + PANEL, channels: 4, background: '#ffffff' } })
    .composite([{ input: top, top: 0, left: 0 }, { input: Buffer.from(panel), top: HH, left: 0 }])
    .png().toBuffer();
  // Round the corners at full size first: sharp resizes before it composites
  const cornered = await sharp(card).composite([{ input: rounded, blend: 'dest-in' }]).png().toBuffer();
  return sharp(cornered).flatten({ background: '#ffffff' }).resize(width).jpeg({ quality: 82 }).toBuffer();
}

function fingerprintFor(venue, kind, code, coverUrl, { live = true } = {}) {
  const rewarding = kind === 'register' && live;
  const points = rewarding ? rewardService.effectiveEarnRate(venue) : '';
  const first = rewarding ? rewardProgress.firstReward(venue.offers) : null;
  const reward = first ? `${first.pointsCost}:${first.title}` : '';
  // The card's words too: a copy change republishes without a version bump
  const copy = copyFor(venue, kind, { live });
  // A store's title is its name (already below); the generic and scan cards
  // have a written title, so a reworded one must republish too (2026-11-16)
  const fixedTitle = venue.genericJoin ? [copy.title] : [];
  const words = [copy.subtitle, ...copy.hook, copy.lead || '', ...fixedTitle, ...(copy.name ? ['name-first'] : [])].join('/');
  return crypto.createHash('md5').update([venue.venueName, points, reward, words, coverUrl || '', kind, code, `v${HEADER_VERSION}`].join('|')).digest('hex');
}

/// Creates or refreshes the store's experiences. Returns what's on the venue
/// afterwards, with `changed` listing the kinds that were (re)published.
async function syncVenue(venue, { force = false, kinds = KINDS, live = true } = {}) {
  if (!asc.configured()) return { skipped: 'not configured', experiences: venue.appClipExperiences || {} };
  const existing = { ...(venue.appClipExperiences || {}) };
  const coverUrl = await coverUrlFor(venue);
  const changed = [];
  const nfc = require('./nfcStickerService');
  for (const kind of kinds) {
    if (kind === 'points' && !nfc.hasPointsSticker(venue)) continue;
    const code = kind === 'register' ? venue.registerCode : venue.windowCode;
    if (!code) continue;
    const link = kind === 'points' ? nfc.pointsCardLink(venue) : rewardService.stickerUrl(code);
    const fingerprint = fingerprintFor(venue, kind, code, coverUrl, { live });
    const current = existing[kind];
    if (current && current.fingerprint === fingerprint && current.link === link && !force) continue;

    const { title, subtitle } = copyFor(venue, kind, { live });
    const image = await headerImagePNG(venue, kind, coverUrl, { live });
    const imageId = await uploadHeaderImage(image, `${venue.venueId}-${kind}-1800x1200.jpg`);
    let record;
    // Whatever Apple already has for this link is the card to keep, if its
    // words still fit: the venue's record, or a card published before the
    // record existed. Words changed (a rename, new points) mean a new card,
    // since Apple lets only the picture change on a published one.
    // One card per link, kept for life: new words or a new picture edit it
    // in place. Only a code that changed (a rotated register code) gets a
    // new card, and the old code's card stops serving.
    let target = current && current.id && current.link === link ? current : await findExperienceByLink(link);
    if (target) {
      if (target.title !== title || target.subtitle !== subtitle || target.status === 'REMOVED') {
        await updateExperienceWords({ id: target.id, title, subtitle });
      }
      const data = await updateExperienceImage({ id: target.id, imageId, status: target.status });
      record = { id: data.id, imageId, link, title, subtitle, fingerprint, status: data.attributes.status };
    } else {
      if (current && current.id && current.link !== link) {
        await removeExperience(current.id).catch((e) => console.warn('⚠️ App Clip: could not retire the old code\'s card:', e.message));
      }
      const data = await createExperience({ link, title, subtitle, imageId, businessCategory: businessCategoryFor(venue) });
      record = { id: data.id, imageId, link, title, subtitle, fingerprint, status: data.attributes.status };
    }
    record.syncedAt = new Date().toISOString();
    existing[kind] = record;
    changed.push(kind);
  }
  if (changed.length) {
    await getFirestore().collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(venue.venueId)
      .set({ appClipExperiences: existing }, { merge: true });
  }
  return { changed, experiences: existing };
}

/// Fire-and-forget for request handlers: a card that lags is never a reason
/// to fail a rename or a cover-photo change.
function syncVenueQuiet(venue, options) {
  if (!asc.configured()) return;
  syncVenue(venue, options).catch((error) => console.error('⚠️ App Clip experience sync failed:', venue.venueId, error.message));
}

/// A store just created (from a place, a claim or a storefront) gets its
/// cards now rather than at the 4:30 AM job, by the job's own rule: the
/// register card promises points where loyalty is live or the store is
/// unclaimed (a demo). Reads the store fresh, so call it after the owner is
/// set. Fire-and-forget (Wes, 2026-11-02: Fresh Monkee's new codes showed
/// the generic card all day).
function publishNewVenueQuiet(venueId) {
  if (!asc.configured() || !venueId) return;
  (async () => {
    const doc = await getFirestore().collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(venueId).get();
    if (!doc.exists) return;
    const venue = { venueId: doc.id, ...doc.data() };
    const live = !venue.ownerUserId || await require('./liveVenues').isLiveVenue(venue);
    await syncVenue(venue, { live });
  })().catch((error) => console.error('⚠️ App Clip card publish failed for new store', venueId, error.message));
}

/// The one App Clip card for every Scan Action QR: Apple matches the
/// longest registered prefix, so https://api.favcircles.com/q covers each
/// /q/<code>. Run once per change (scripts/publish-scan-action-clip-card.js),
/// AFTER the clip build that opens /q links is live.
const SCAN_ACTION_LINK = 'https://api.favcircles.com/q';
async function publishScanActionExperience({ dryRun = false } = {}) {
  if (!asc.configured()) return { skipped: 'not configured' };
  const card = { genericJoin: true, scanActions: true, venueName: 'FavCircles', venueId: 'scan-actions' };
  const { title, subtitle } = copyFor(card, 'window');
  const existing = await findExperienceByLink(SCAN_ACTION_LINK);
  if (dryRun) return { dryRun: true, link: SCAN_ACTION_LINK, title, subtitle, existing: existing ? existing.id : null };
  const image = await headerImagePNG(card, 'window', null);
  const imageId = await uploadHeaderImage(image, `scan-actions-v${HEADER_VERSION}-1800x1200.jpg`);
  if (existing) {
    if (existing.title !== title || existing.subtitle !== subtitle || existing.status === 'REMOVED') {
      await updateExperienceWords({ id: existing.id, title, subtitle });
    }
    const data = await updateExperienceImage({ id: existing.id, imageId, status: existing.status });
    return { updated: data.id, status: data.attributes.status };
  }
  const data = await createExperience({ link: SCAN_ACTION_LINK, title, subtitle, imageId, businessCategory: 'FOOD_AND_DRINK' });
  return { created: data.id, status: data.attributes.status };
}

/// The one App Clip card for every friend's card and profile QR (Wes,
/// 2026-12-03: "an introduction through the app clip rather than simply
/// taking them to the app download page"). https://api.favcircles.com/connect
/// covers each /connect/<userId>. Run once per change
/// (scripts/publish-friend-invite-clip-card.js), AFTER the clip build that
/// opens /connect links is live, together with CLIP_FRIEND_INVITE=1.
const FRIEND_INVITE_LINK = 'https://api.favcircles.com/connect';
async function publishFriendInviteExperience({ dryRun = false } = {}) {
  if (!asc.configured()) return { skipped: 'not configured' };
  const card = { genericJoin: true, friendInvite: true, venueName: 'FavCircles', venueId: 'friend-invite' };
  const { title, subtitle } = copyFor(card, 'window');
  const existing = await findExperienceByLink(FRIEND_INVITE_LINK);
  if (dryRun) return { dryRun: true, link: FRIEND_INVITE_LINK, title, subtitle, existing: existing ? existing.id : null };
  const image = await headerImagePNG(card, 'window', null);
  const imageId = await uploadHeaderImage(image, `friend-invite-v${HEADER_VERSION}-1800x1200.jpg`);
  if (existing) {
    if (existing.title !== title || existing.subtitle !== subtitle || existing.status === 'REMOVED') {
      await updateExperienceWords({ id: existing.id, title, subtitle });
    }
    const data = await updateExperienceImage({ id: existing.id, imageId, status: existing.status });
    return { updated: data.id, status: data.attributes.status };
  }
  const data = await createExperience({ link: FRIEND_INVITE_LINK, title, subtitle, imageId, businessCategory: 'FOOD_AND_DRINK' });
  return { created: data.id, status: data.attributes.status };
}

module.exports = {
  // For one-link cards built elsewhere (friendCoinClipCard.js)
  uploadHeaderImage, createExperience, findExperienceByLink, updateExperienceWords, updateExperienceImage,
  charcoalSVG, mapPin, streetGridSVG, SERIF, SANS, W, H, esc, clip,
  hookFontSize, nameLines, publishFriendInviteExperience, FRIEND_INVITE_LINK, publishScanActionExperience, SCAN_ACTION_LINK, KINDS, HEADER_VERSION, copyFor, cardPreviewJPEG, businessCategoryFor, wrapName, headerImagePNG, fingerprintFor, syncVenue, syncVenueQuiet, publishNewVenueQuiet, removeExperience, TITLE_MAX, SUBTITLE_MAX };
