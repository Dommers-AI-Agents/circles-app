// Print-ready PDFs for a venue's two QR codes, in the shapes a store actually
// puts up. Everything is drawn at real size (72 pt = 1 in), so a "3 in" QR
// prints at 3 in on plain paper at 100% — the fix for "the code fills a whole
// letter page".
//
//   kind    'window'   scan-to-save code (free owner tier; no points promise)
//           'register' earn-points-every-visit code (Business tier)
//   format  'sign'     letter portrait sign
//           'tent'     letter sheet folded in half the long way (faces 11 × 4¼ in)
//           'smallTent' 4 × 5½ in two-face tent cut from a letter sheet
//           'card'     4 × 6 in counter card (photo frame / acrylic stand)
//           'stickers' a sheet of 24 1½ in square stickers (Avery 22805), the
//                      code alone, to cover an old code on a printed sticker
//
// renderStoreStickers puts MANY stores on one Avery sheet, one sticker each,
// with the store's name under its code (one window sticker per store).
//   qr      'small' | 'medium' | 'large' → 1 / 3 / 4 in, clamped to the face
//
// The email flows keep calling the old three names; they map onto this.

const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const rewardService = require('./rewardService');
const { ServiceError } = require('../utils/serviceError');

const path = require('path');
const rewardProgress = require('./rewardProgress');
const { coverJPEG } = require('./storeCoverPhoto');
const rewardConfig = require('../config/rewardConfig');
const roundLabelArt = require('./roundLabelArt');
const tentCardArt = require('./tentCardArt');
const sleeveLabelArt = require('./sleeveLabelArt');

// The FavCircles palette (the App Clip card's): navy and blue, the yellow
// call-to-action pill, warm white
const BRAND = '#3182CE';
const NAVY = '#1A365D';
const YELLOW = '#F6C945';
const GREEN = '#38A169';
const CREAM = '#FFFBF0';
const INK = '#1A202C';
const INK_SOFT = '#4A5568';
const GUIDE = '#CBD5E0';
const GUIDE_TEXT = '#A0AEC0';
const IN = 72;
const APP_ICON = path.join(__dirname, '..', 'assets', 'brand', 'app-icon-256.png');

const KINDS = ['window', 'register'];
const FORMATS = ['sign', 'tent', 'smallTent', 'card', 'stickers'];
// small: 1 in (Wes, 2026-10-30: a table tent wants a small code and a big photo)
const QR_INCHES = { small: 1, medium: 3, large: 4 };

// Page / face geometry per format, in points
// Home printers can't print the outer ~¼ in of a letter page, which cut
// off the small tent's footer (Wes, 2026-10-30). Letter formats keep every
// face SAFE inside the page edge; the fold stays on the sheet's centre line.
const SAFE = 0.3 * IN;
const GEOMETRY = {
  sign: { page: [8.5 * IN, 11 * IN], face: [8.5 * IN - 2 * SAFE, 11 * IN - 2 * SAFE] },
  tent: { page: [11 * IN, 8.5 * IN], face: [11 * IN - 2 * SAFE, 4.25 * IN - SAFE] },
  smallTent: { page: [8.5 * IN, 11 * IN], face: [4 * IN, 5.5 * IN - SAFE] },
  card: { page: [4 * IN, 6 * IN] },
  stickers: { page: [8.5 * IN, 11 * IN] }
};

// Label stock, measured from Avery's own blank templates (not third-party
// spec pages, which had 22805's side margin and pitch wrong).
//   avery22805  1½ in squares, 4 × 6. Covers the App Store code on the round
//               FavCircles window stickers (Wes, 2026-10-30): that code's dots
//               are 1.06 in (5½ in sticker) or 1.25 in (6 in), inside a white
//               frame 1.30 / 1.54 in; 1½ in clears the words above and the
//               footer below on both.
//   avery94102  ¾ in squares, 8 × 10. Covers the App Store code on the 4 in
//               coasters: a 0.65 in white frame, 0.57 in of dots, with text
//               close above it on the front.
const STICKER_SHEETS = {
  avery22805: { label: 'Avery 22805 (1½ in square, 24 per sheet)', size: 1.5 * IN, cols: 4, rows: 6,
    left: 0.78125 * IN, top: 0.5 * IN, pitchX: 1.8125 * IN, pitchY: 1.7 * IN },
  avery94102: { label: 'Avery 94102 (¾ in square, 80 per sheet)', size: 0.75 * IN, cols: 8, rows: 10,
    left: 0.375 * IN, top: 0.625 * IN, pitchX: 1 * IN, pitchY: 1 * IN }
};
const STICKER_SHEET = STICKER_SHEETS.avery22805;
// The code inside each sticker: ⅛ in of white all round, so a sheet fed
// slightly off still keeps every dot on its sticker
const STICKER_QR = 1.25 * IN;
// On a coaster sticker, 0.06 in of white all round
const COASTER_QR = 0.63 * IN;
const STICKER_INK = '#1B1E24';

// Copy per kind (Wes, 2026-10-30: signs owners love to put out and customers
// find attractive). The window code never promises points; the register code
// names the store's first reward when it has one.
function copyFor(kind, venue) {
  // The generic "Join FavCircles" code: not a store (Wes, 2026-11-09) — the
  // sign invites people into the app, never to "save us"
  if (venue && venue.genericJoin) {
    return {
      pill: "What's your favorite place?",
      scan: 'Point your phone camera here',
      reward: null,
      steps: ['Scan', 'Join free', 'Save your favorites'],
      foot: 'Your map of favorite places · favcircles.com'
    };
  }
  if (kind === 'register') {
    const earnRate = rewardService.effectiveEarnRate(venue);
    const first = rewardProgress.firstReward(venue.offers);
    return {
      pill: `Earn ${earnRate} points every visit`,
      scan: 'Scan at the register',
      reward: first ? `${first.pointsCost} points = ${first.title}` : 'Collect points, redeem them right here',
      steps: null,
      foot: 'Free to join · favcircles.com'
    };
  }
  return {
    pill: 'Love it here? Save us!',
    scan: 'Point your phone camera here',
    reward: null,
    steps: ['Scan', 'Save us', 'Get rewards'],
    foot: 'Your map of favorite places · favcircles.com'
  };
}

function codeFor(kind, venue) {
  const code = kind === 'register' ? venue.registerCode : venue.windowCode;
  if (!code) throw new ServiceError(404, 'NO_CODE', `This store has no ${kind} code yet`);
  return code;
}

// Validates and normalises the options the endpoint and the emails pass in.
// Defaults: the small table tent with a 2 in code (Wes, 2026-10-30)
function printOptions({ kind = 'window', format = 'smallTent', qr = 'small' } = {}) {
  if (!KINDS.includes(kind)) throw new ServiceError(400, 'BAD_KIND', 'kind must be window or register');
  if (!FORMATS.includes(format)) throw new ServiceError(400, 'BAD_FORMAT', 'format must be sign, tent, smallTent, card or stickers');
  if (!QR_INCHES[qr]) throw new ServiceError(400, 'BAD_QR_SIZE', 'qr must be small, medium or large');
  return { kind, format, qr, qrInches: QR_INCHES[qr] };
}

const pdfToBuffer = (doc) => new Promise((resolve, reject) => {
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  doc.on('end', () => resolve(Buffer.concat(chunks)));
  doc.on('error', reject);
  doc.end();
});

// QR codes are drawn as vector squares in the PDF, not embedded PNGs: sharp
// at any print size, ~30× smaller files, and ~40× faster — encoding the PNGs
// (pngjs) was 95% of the render time (2026-11-05: a 30-store sticker sheet
// took close to a minute and timed the test out under load).
const QR_MARGIN = 1; // quiet-zone modules inside the drawn square, as the PNGs had
const qrCode = (code, dark = '#000000') => ({
  modules: QRCode.create(rewardService.stickerUrl(code), { errorCorrectionLevel: 'M' }).modules,
  dark
});

/** Draw a QR (from qrCode) filling the size × size square at (x, y). */
function drawQR(doc, qr, x, y, size) {
  const { modules, dark } = qr;
  const n = modules.size;
  const cell = size / (n + QR_MARGIN * 2);
  doc.save();
  doc.rect(x, y, size, size).fill('#FFFFFF');
  // One rectangle per horizontal run of dark modules keeps the PDF small
  for (let row = 0; row < n; row++) {
    let col = 0;
    while (col < n) {
      if (!modules.get(row, col)) { col += 1; continue; }
      const start = col;
      while (col < n && modules.get(row, col)) col += 1;
      // A hair of overlap so no white seams show between modules when printed
      doc.rect(x + (start + QR_MARGIN) * cell, y + (row + QR_MARGIN) * cell, (col - start) * cell + 0.01, cell + 0.01);
    }
  }
  doc.fill(dark);
  doc.restore();
}

// --- drawing helpers ------------------------------------------------------

/** The largest font size (≤ max, ≥ min) at which `text` fits `maxLines` lines of `width`. */
function fitSize(doc, text, font, max, min, width, maxLines) {
  let size = max;
  for (; size > min; size -= 0.5) {
    const h = doc.font(font).fontSize(size).heightOfString(text, { width });
    if (h <= size * 1.25 * maxLines) break;
  }
  return size;
}

/** The hero: the store's photo under a dark fade (or the brand gradient with
 *  soft circles), the FavCircles mark, and the store's name. */
function drawHero(doc, { venue, cover, x, y, w, h, s }) {
  doc.save();
  doc.rect(x, y, w, h).clip();
  if (cover) {
    doc.image(cover, x, y, { cover: [w, h], align: 'center', valign: 'center' });
    const fade = doc.linearGradient(x, y, x, y + h);
    fade.stop(0, NAVY, 0.35).stop(0.45, NAVY, 0.05).stop(1, NAVY, 0.88);
    doc.rect(x, y, w, h).fill(fade);
  } else {
    const grad = doc.linearGradient(x, y, x + w, y + h);
    grad.stop(0, NAVY).stop(1, BRAND);
    doc.rect(x, y, w, h).fill(grad);
    doc.fillOpacity(0.09).fillColor('#FFFFFF');
    doc.circle(x + w * 0.88, y + h * 0.18, h * 0.55).fill();
    doc.circle(x + w * 0.08, y + h * 1.05, h * 0.5).fill();
    doc.fillOpacity(1);
  }
  doc.restore();

  // FavCircles mark, top left
  const pad = 14 * s;
  const icon = 20 * s;
  doc.save();
  doc.roundedRect(x + pad, y + pad, icon, icon, icon * 0.24).clip();
  doc.image(APP_ICON, x + pad, y + pad, { width: icon, height: icon });
  doc.restore();
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(11 * s)
    .text('FavCircles', x + pad + icon + 6 * s, y + pad + (icon - 11 * s) / 2 + 1, { lineBreak: false });

  // The store's name, bottom left, up to two lines, never up into the mark
  const nameW = w - pad * 2;
  const room = h - (pad + icon + 10 * s) - pad * 1.6;
  let size = fitSize(doc, venue.venueName, 'Helvetica-Bold', 28 * s, 13 * s, nameW, 2);
  let nameH = doc.font('Helvetica-Bold').fontSize(size).heightOfString(venue.venueName, { width: nameW });
  while (nameH > room && size > 13 * s) {
    size -= 0.5;
    nameH = doc.font('Helvetica-Bold').fontSize(size).heightOfString(venue.venueName, { width: nameW });
  }
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(size)
    .text(venue.venueName, x + pad, y + h - pad * 1.6 - nameH, { width: nameW, lineGap: -size * 0.05 });
}

/** The yellow call-to-action pill, centred on (cx, cy). */
function drawPill(doc, text, cx, cy, s, maxW) {
  const size = fitSize(doc, text, 'Helvetica-Bold', 15 * s, 9 * s, maxW - 36 * s, 1);
  const textW = doc.font('Helvetica-Bold').fontSize(size).widthOfString(text);
  const w = Math.min(maxW, textW + 36 * s);
  const h = size + 16 * s;
  doc.roundedRect(cx - w / 2, cy - h / 2 + 1.5 * s, w, h, h / 2).fill('#00000022');
  doc.roundedRect(cx - w / 2, cy - h / 2, w, h, h / 2).fill(YELLOW);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(size)
    .text(text, cx - w / 2, cy - size / 2 + 0.5, { width: w, align: 'center', lineBreak: false });
  return h;
}

/** The QR on a white card with a blue frame and corner accents. */
function drawQRCard(doc, qr, x, y, size, s) {
  const pad = 10 * s;
  const outer = size + pad * 2;
  const r = 14 * s;
  doc.roundedRect(x, y, outer, outer, r).fill('#FFFFFF');
  doc.roundedRect(x, y, outer, outer, r).lineWidth(2.2 * s).strokeColor(BRAND).stroke();
  drawQR(doc, qr, x + pad, y + pad, size);
  // Yellow corner ticks just outside the frame: the eye goes to the code
  const t = 16 * s;
  const o = 5 * s;
  doc.lineWidth(3 * s).strokeColor(YELLOW).lineCap('round');
  for (const [cx, cy, dx, dy] of [[x - o, y - o, 1, 1], [x + outer + o, y - o, -1, 1],
    [x - o, y + outer + o, 1, -1], [x + outer + o, y + outer + o, -1, -1]]) {
    doc.moveTo(cx, cy + dy * t).lineTo(cx, cy).lineTo(cx + dx * t, cy).stroke();
  }
  doc.lineCap('butt');
  return outer;
}

/** Scan → Save → Share, as numbered dots; or the store's first reward as a chip. */
function drawPerks(doc, copy, x, y, w, s) {
  if (copy.steps) {
    const colors = [BRAND, YELLOW, GREEN];
    const colW = w / copy.steps.length;
    const dot = 9 * s;
    let maxH = 0;
    copy.steps.forEach((label, i) => {
      const cx = x + colW * i + colW / 2;
      doc.circle(cx, y + dot, dot).fill(colors[i]);
      doc.fillColor(i === 1 ? INK : '#FFFFFF').font('Helvetica-Bold').fontSize(10 * s)
        .text(String(i + 1), cx - dot, y + dot - 5 * s, { width: dot * 2, align: 'center', lineBreak: false });
      doc.fillColor(INK_SOFT).font('Helvetica').fontSize(9.5 * s)
        .text(label, x + colW * i + 2 * s, y + dot * 2 + 4 * s, { width: colW - 4 * s, align: 'center' });
      maxH = Math.max(maxH, doc.y - y);
    });
    return maxH;
  }
  const size = fitSize(doc, copy.reward, 'Helvetica-Bold', 12 * s, 8 * s, w - 28 * s, 1);
  const textW = doc.font('Helvetica-Bold').fontSize(size).widthOfString(copy.reward);
  const chipW = Math.min(w, textW + 40 * s);
  const chipH = size + 14 * s;
  const cx = x + (w - chipW) / 2;
  doc.roundedRect(cx, y, chipW, chipH, chipH / 2).fill('#FEF5D7');
  doc.circle(cx + 12 * s, y + chipH / 2, 4 * s).fill(YELLOW);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(size)
    .text(copy.reward, cx + 20 * s, y + (chipH - size) / 2 + 0.5, { width: chipW - 26 * s, align: 'center', lineBreak: false });
  return chipH;
}

function drawFooter(doc, text, x, y, w, h, s) {
  doc.rect(x, y, w, h).fill(NAVY);
  // As large as the bar and the width allow (bigger, Wes 2026-10-30)
  const size = fitSize(doc, text, 'Helvetica-Bold', Math.min(14 * s, h * 0.5), 7, w - 16 * s, 1);
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(size)
    .text(text, x, y + h / 2 - size / 2, { width: w, align: 'center', lineBreak: false });
}

// --- the faces ---------------------------------------------------------------

// One portrait face: photo hero with the store's name, the pill on its edge,
// the framed code, what to do, the perks, the brand footer. `s` is 1 on a
// 4 in wide face and grows on a bigger one. A wide, low face (the letter
// tent's 11 × 4¼ in) gets drawWideFace instead.
function drawFace(doc, { venue, kind, qr, qrPt, W, H, cover }) {
  const copy = copyFor(kind, venue);
  const s = Math.min(Math.max(Math.min(W / (4 * IN), H / (6 * IN)), 0.8), 1.9);
  if (W / H > 1.6) return drawWideFace(doc, { venue, copy, qr, qrPt, W, H, cover, s });

  doc.rect(0, 0, W, H).fill(CREAM);
  const heroH = H * 0.4;
  drawHero(doc, { venue, cover, x: 0, y: 0, w: W, h: heroH, s });
  const pillH = drawPill(doc, copy.pill, W / 2, heroH, s, W - 36 * s);

  const footH = 34 * s;
  const scanSize = 12 * s;
  const perksH = copy.steps ? 38 * s : 26 * s;
  const top = heroH + pillH / 2 + 16 * s;
  const bottom = H - footH - 14 * s;
  // The code at the asked size, within what's left between pill and perks
  const room = bottom - top - (scanSize + 10 * s) - perksH - 14 * s - 20 * s - 20 * s;
  const qrSize = Math.max(Math.min(qrPt, W - 80 * s, room), IN);
  const cardSize = qrSize + 20 * s;
  const block = cardSize + 12 * s + scanSize + 14 * s + perksH;
  let y = top + Math.max(0, (bottom - top - block) / 2);

  drawQRCard(doc, qr, (W - cardSize) / 2, y, qrSize, s);
  y += cardSize + 12 * s;
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(scanSize)
    .text(copy.scan, 0, y, { width: W, align: 'center', lineBreak: false });
  y += scanSize + 14 * s;
  drawPerks(doc, copy, 22 * s, y, W - 44 * s, s);
  drawFooter(doc, copy.foot, 0, H - footH, W, footH, s);
  return qrSize;
}

// Photo hero on the left, the words in the middle, the code on the right.
function drawWideFace(doc, { venue, copy, qr, qrPt, W, H, cover, s: faceScale }) {
  // A low face's scale comes from its height, and the middle column carries
  // the words at a size that reads across a table
  const s = Math.max(faceScale, (H / (4.25 * IN)) * 1.35);
  doc.rect(0, 0, W, H).fill(CREAM);
  const footH = 24 * s;
  const heroW = W * 0.4;
  drawHero(doc, { venue, cover, x: 0, y: 0, w: heroW, h: H - footH, s: s * 0.75 });

  const qrSize = Math.max(Math.min(qrPt, H - footH - 56 * s), IN);
  const cardSize = qrSize + 20 * s;
  const cardX = W - cardSize - 28 * s;
  const cardY = (H - footH - cardSize) / 2;
  drawQRCard(doc, qr, cardX, cardY, qrSize, s);

  const midX = heroW + 22 * s;
  const midW = cardX - midX - 26 * s;
  const pillH = 15 * s + 16 * s;
  const scanH = 13 * s;
  const perksH = copy.steps ? 38 * s : 26 * s;
  const block = pillH + 16 * s + scanH + 18 * s + perksH;
  let y = (H - footH - block) / 2;
  drawPill(doc, copy.pill, midX + midW / 2, y + pillH / 2, s, midW);
  y += pillH + 16 * s;
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(scanH)
    .text(copy.scan, midX, y, { width: midW, align: 'center', lineBreak: false });
  y += scanH + 18 * s;
  drawPerks(doc, copy, midX, y, midW, s);
  drawFooter(doc, copy.foot, 0, H - footH, W, footH, s);
  return qrSize;
}

// The fold line only: a label on the face printed over the store's photo
// (Wes, 2026-10-30). Where the sheet has a margin, the label goes there.
function foldGuide(doc, x1, y, x2) {
  doc.moveTo(x1, y).lineTo(x2, y)
    .dash(6, { space: 6 }).strokeColor(GUIDE).lineWidth(0.5).stroke().undash();
}

function cutGuide(doc, x1, y1, x2, y2) {
  doc.moveTo(x1, y1).lineTo(x2, y2)
    .dash(2, { space: 3 }).strokeColor(GUIDE).lineWidth(0.5).stroke().undash();
}

// Two identical faces, the top one drawn upside down so both stand upright
// once the sheet is folded along the line between them.
// The fold is at y = originY + faceH (the sheet's centre line); the top face
// starts originY below the page edge, the bottom one ends originY above it.
function drawTent(doc, args, faceW, faceH, originX = 0, originY = 0) {
  const fold = originY + faceH;
  doc.save(); doc.translate(originX, fold); drawFace(doc, { ...args, W: faceW, H: faceH }); doc.restore();
  doc.save(); doc.rotate(180, { origin: [originX + faceW / 2, originY + faceH / 2] });
  doc.translate(originX, originY); drawFace(doc, { ...args, W: faceW, H: faceH }); doc.restore();
  foldGuide(doc, originX, fold, originX + faceW);
}

// A named sticker's code is smaller, leaving a line for the store's name
// under it. 1.12 in still covers the old 1.06 in dots edge to edge, and the
// sticker itself (opaque, 1½ in) covers the 6 in sticker's 1.25 in ones.
const NAMED_STICKER_QR = 1.12 * IN;
// A store's own coaster sticker: the code with 0.075 in of white at the sides
// and its name on the strip below
const COASTER_NAMED_QR = 0.6 * IN;
const STICKERS_PER_SHEET = STICKER_SHEET.cols * STICKER_SHEET.rows;
const MAX_STORE_STICKERS = 96;

// Sticker sheets: one entry per sticker ({ qr, name, qrSize }), filled left
// to right and top to bottom from position `startAt` (so a half-used sheet
// isn't wasted), onto as many pages as it takes. The QR size option doesn't
// apply; the sticker sets it.
function drawStickerSheets(entries, startAt = 1, sheet = STICKER_SHEET) {
  const { size, cols, rows, left, top, pitchX, pitchY } = sheet;
  const perSheet = cols * rows;
  const doc = new PDFDocument({ size: GEOMETRY.stickers.page, margin: 0, autoFirstPage: false });
  let slot = 0;
  entries.forEach((entry, i) => {
    if (i === 0) { doc.addPage(); slot = startAt - 1; stickerHeader(doc, sheet); }
    else if (slot >= perSheet) { doc.addPage(); slot = 0; stickerHeader(doc, sheet); }
    const x = left + (slot % cols) * pitchX;
    const y = top + Math.floor(slot / cols) * pitchY;
    if (entry.name) {
      // A named sticker: the code high, the store's name on the strip under
      // it. The 1½ in sticker has room for a 7 pt name; the ¾ in coaster
      // sticker keeps a 0.60 in code (every dot still ½ mm) and a 4 pt name,
      // enough to sort a sheet of many stores (Wes, 2026-11-24).
      const small = size < 1 * IN;
      const q = entry.qrSize || (small ? COASTER_NAMED_QR : NAMED_STICKER_QR);
      const topPad = small ? 0.03 * IN : 0.06 * IN;
      const gap = small ? 0.015 * IN : 0.06 * IN;
      const side = small ? 0.03 * IN : 0.08 * IN;
      const pad = (size - q) / 2;
      drawQR(doc, entry.qr, x + pad, y + topPad, q);
      const nameSize = small
        ? fitSize(doc, entry.name, 'Helvetica-Bold', 4.5, 3.5, size - 2 * side, 1)
        : fitSize(doc, entry.name, 'Helvetica-Bold', 7, 5, size - 2 * side, 1);
      doc.fillColor(STICKER_INK).font('Helvetica-Bold').fontSize(nameSize)
        .text(entry.name, x + side, y + topPad + q + gap,
          { width: size - 2 * side, align: 'center', lineBreak: false, ellipsis: true, height: nameSize * 1.3 });
    } else {
      const qrSize = entry.qrSize || STICKER_QR;
      const inset = (size - qrSize) / 2;
      drawQR(doc, entry.qr, x + inset, y + inset, qrSize);
    }
    slot += 1;
  });
  return pdfToBuffer(doc);
}

function stickerHeader(doc, sheet) {
  doc.fillColor(GUIDE_TEXT).font('Helvetica').fontSize(7)
    .text(`${sheet.label} · print at 100% / Actual size · try one on plain paper first`,
      0, 0.22 * IN, { width: GEOMETRY.stickers.page[0], align: 'center', lineBreak: false });
}

// One store's code on every sticker of a sheet
async function renderStickerSheet(code) {
  const qr = qrCode(code, STICKER_INK);
  return drawStickerSheets(Array.from({ length: STICKERS_PER_SHEET }, () => ({ qr })));
}

// Coasters: two stickers per coaster (one for each side), on ¾ in Avery
// 94102 squares. With no stores: the generic "Join FavCircles" App Clip code,
// `coasters` of them. With `venues`: each store's own window code with its
// name under it, `coasters` coasters per store, stores in the order given
// (Wes, 2026-11-24: a coaster the store can scan to see its own card).
const COASTER_SHEET = STICKER_SHEETS.avery94102;
const COASTER_STICKERS_PER_SHEET = COASTER_SHEET.cols * COASTER_SHEET.rows;
const MAX_COASTERS = 1000;
const MAX_COASTER_STORES = 40; // 40 stores × 1 coaster = one sheet

async function renderCoasterStickers({ coasters, startAt = 1, venues = null } = {}) {
  const perStore = Array.isArray(venues);
  const count = Number(coasters === undefined ? (perStore ? 1 : COASTER_STICKERS_PER_SHEET / 2) : coasters);
  if (!Number.isInteger(count) || count < 1 || count > MAX_COASTERS) {
    throw new ServiceError(400, 'BAD_COUNT', `coasters must be 1 to ${MAX_COASTERS}`);
  }
  const start = Number(startAt);
  if (!Number.isInteger(start) || start < 1 || start > COASTER_STICKERS_PER_SHEET) {
    throw new ServiceError(400, 'BAD_START', `startAt must be 1 to ${COASTER_STICKERS_PER_SHEET}`);
  }
  if (!perStore) {
    const qr = qrCode(rewardConfig.GENERIC_JOIN_CODE, STICKER_INK);
    const entries = Array.from({ length: count * 2 }, () => ({ qr, qrSize: COASTER_QR }));
    return drawStickerSheets(entries, start, COASTER_SHEET);
  }
  if (!venues.length) throw new ServiceError(400, 'NO_STORES', 'Pick at least one store');
  if (venues.length > MAX_COASTER_STORES) {
    throw new ServiceError(400, 'TOO_MANY_STORES', `At most ${MAX_COASTER_STORES} stores at a time`);
  }
  if (count * 2 * venues.length > MAX_COASTERS * 2) {
    throw new ServiceError(400, 'BAD_COUNT', `At most ${MAX_COASTERS} coasters at a time`);
  }
  const entries = [];
  for (const venue of venues) {
    const qr = qrCode(codeFor('window', venue), STICKER_INK);
    const name = String(venue.venueName || '').trim() || 'Store';
    for (let i = 0; i < count * 2; i++) entries.push({ qr, name });
  }
  return drawStickerSheets(entries, start, COASTER_SHEET);
}

// Many stores, one sticker each, named, in the order given
async function renderStoreStickers(venues, { kind = 'window', startAt = 1 } = {}) {
  if (!KINDS.includes(kind)) throw new ServiceError(400, 'BAD_KIND', 'kind must be window or register');
  const start = Number(startAt);
  if (!Number.isInteger(start) || start < 1 || start > STICKERS_PER_SHEET) {
    throw new ServiceError(400, 'BAD_START', `startAt must be 1 to ${STICKERS_PER_SHEET}`);
  }
  if (!venues.length) throw new ServiceError(400, 'NO_STORES', 'Pick at least one store');
  if (venues.length > MAX_STORE_STICKERS) {
    throw new ServiceError(400, 'TOO_MANY_STORES', `At most ${MAX_STORE_STICKERS} stores at a time`);
  }
  const entries = await Promise.all(venues.map(async (venue) => ({
    qr: qrCode(codeFor(kind, venue), STICKER_INK),
    name: String(venue.venueName || '').trim() || 'Store'
  })));
  return drawStickerSheets(entries, start);
}

// Totem QR labels (Wes, 2026-11-22): one 1½ in round label per store for the
// Totem's base, on Avery 8293 / Presta 94506 (4 × 5, 2 in pitch, centred on
// Letter). The label sits over the base's NFC sticker, so its link is the same
// one the sticker carries: the window code + ?t=totem (the "Totem" Points
// sticker's tag). The drawing is services/roundLabelArt.js, shared with the Mac
// scripts: "TAP OR SCAN" round the top, the code, the store's name round the
// bottom, words in navy, no ring (Wes, 2026-11-24). The name also prints small under each
// label, on the backing that peels away, in full.
// The Totem's tag pays points at every store (nfcStickerService.TOTEM_TAG), and
// its label carries the points address /s/<code>/p, which gets the store's
// "Love it here? Save us. Earn points!" card (2026-12-05)
const TOTEM_TAG = 'totem';
const TOTEM_SHEET = { label: 'Avery 8293 or Presta 94506 (1½ in round, 20 per sheet)', diameter: roundLabelArt.TOTEM_LABEL.diameter,
  cols: 4, rows: 5, pitch: 2 * IN, firstX: 1.25 * IN, firstY: 1.5 * IN };
const TOTEM_LABELS_PER_SHEET = TOTEM_SHEET.cols * TOTEM_SHEET.rows;
const MAX_TOTEM_LABELS = 100;
// Table stickers go one to a table, so a store can have several of its own
// (Wes, 2026-11-24: "add a copies choice"). A Totem has one base: one label.
const MAX_TABLE_COPIES = 100;
const MAX_ROUND_LABELS = 400; // 20 sheets

const totemUrl = (code) => `${rewardService.stickerUrl(code)}/p?t=${TOTEM_TAG}`;

function drawTotemLabel(doc, cx, cy, url, name) {
  roundLabelArt.drawTotemLabel(doc, cx, cy, url);
  // The label itself carries no name (the print has it engraved); the backing says whose it is
  if (name) {
    doc.font('Helvetica').fontSize(6).fillColor(GUIDE_TEXT)
      .text(name, cx - IN * 0.95, cy + TOTEM_SHEET.diameter / 2 + 0.07 * IN, { width: IN * 1.9, align: 'center', lineBreak: false, ellipsis: true, height: 8 });
  }
}

// Table stickers (Wes, 2026-11-24): "Psst… regulars scan this", plain cream (no ring),
// on the same round labels and sheet as the Totem's, `copies` per store (one
// for each table), a store's copies side by side. The link
// is the store's plain window code. The sticker doesn't say whose it is, so
// the store's name on the backing is the only way to tell them apart.
function drawTableSticker(doc, cx, cy, url, name, { clear = false } = {}) {
  roundLabelArt.drawTableSticker(doc, cx, cy, url, { clear });
  if (name) {
    doc.font('Helvetica').fontSize(6).fillColor(GUIDE_TEXT)
      .text(name, cx - IN * 0.95, cy + TOTEM_SHEET.diameter / 2 + 0.09 * IN, { width: IN * 1.9, align: 'center', lineBreak: false, ellipsis: true, height: 8 });
  }
}

// Table stickers also print for clear label stock: the same sheet in Avery's
// Glossy Clear, with no cream behind the print (Wes, 2026-11-24: "transparent
// stickers so all you see is the print"). The Totem label has no background
// to drop, so it has the one stock.
const ROUND_STOCKS = {
  white: { label: TOTEM_SHEET.label, file: 'Avery 8293' },
  clear: { label: 'Avery 94506 Glossy Clear (1½ in round, 20 per sheet)', file: 'Avery 94506 clear' }
};
const ROUND_LABELS = {
  totem: { url: totemUrl, draw: drawTotemLabel, maxCopies: 1, stocks: ['white'] },
  table: { url: (code) => rewardService.stickerUrl(code), draw: drawTableSticker, maxCopies: MAX_TABLE_COPIES, stocks: ['white', 'clear'] }
};
/** The label stock a round-label print names in its file name; 400 when the design doesn't print on it. */
function roundLabelStock(design, stock = 'white') {
  if (!ROUND_LABELS[design].stocks.includes(stock)) {
    throw new ServiceError(400, 'BAD_STOCK', `stock must be ${ROUND_LABELS[design].stocks.join(' or ')}`);
  }
  return ROUND_STOCKS[stock];
}

const renderTotemLabels = (venues, options) => renderRoundLabels('totem', venues, options);
const renderTableStickers = (venues, options) => renderRoundLabels('table', venues, options);

/**
 * What a pick-stores print draws: `copies` entries for each store (its window
 * link and name), a store's copies together, and the checked start position.
 * Refuses a bad count, start, or a print past the limits.
 */
function sheetEntries(venues, { startAt = 1, copies = 1, maxCopies, perSheet, url, maxTotal = MAX_ROUND_LABELS }) {
  const each = Number(copies);
  if (!Number.isInteger(each) || each < 1 || each > maxCopies) {
    throw new ServiceError(400, 'BAD_COPIES', maxCopies === 1 ? 'These print one per store' : `copies must be 1 to ${maxCopies}`);
  }
  const start = Number(startAt);
  if (!Number.isInteger(start) || start < 1 || start > perSheet) {
    throw new ServiceError(400, 'BAD_START', `startAt must be 1 to ${perSheet}`);
  }
  if (!venues.length) throw new ServiceError(400, 'NO_STORES', 'Pick at least one store');
  if (venues.length > MAX_TOTEM_LABELS) {
    throw new ServiceError(400, 'TOO_MANY_STORES', `At most ${MAX_TOTEM_LABELS} stores at a time`);
  }
  if (venues.length * each > maxTotal) {
    throw new ServiceError(400, 'TOO_MANY_LABELS', `At most ${maxTotal} at a time: fewer stores or fewer of each`);
  }
  // `copy` counts a store's own (0 first): sleeve labels alternate their saying by it
  const entries = venues.flatMap((venue) => Array.from({ length: each }, (_, copy) => ({
    url: url(codeFor('window', venue)),
    name: String(venue.venueName || '').trim(),
    copy
  })));
  return { entries, start };
}

// Round labels for each store, in the order given, from any label on the sheet
async function renderRoundLabels(design, venues, { startAt = 1, copies = 1, stock = 'white' } = {}) {
  const { url, draw, maxCopies } = ROUND_LABELS[design];
  const sheetLabel = roundLabelStock(design, stock).label;
  const clear = stock === 'clear';
  const { entries, start } = sheetEntries(venues, { startAt, copies, maxCopies, perSheet: TOTEM_LABELS_PER_SHEET, url });
  const { cols, pitch, firstX, firstY } = TOTEM_SHEET;
  const doc = new PDFDocument({ size: GEOMETRY.stickers.page, margin: 0, autoFirstPage: false });
  const header = () => doc.fillColor(GUIDE_TEXT).font('Helvetica').fontSize(7)
    .text(`${sheetLabel} · print at 100% / Actual size · try one on plain paper first`,
      0, 0.22 * IN, { width: GEOMETRY.stickers.page[0], align: 'center', lineBreak: false });
  let slot = 0;
  entries.forEach((entry, i) => {
    if (i === 0) { doc.addPage(); slot = start - 1; header(); }
    else if (slot >= TOTEM_LABELS_PER_SHEET) { doc.addPage(); slot = 0; header(); }
    draw(doc, firstX + (slot % cols) * pitch, firstY + Math.floor(slot / cols) * pitch, entry.url, entry.name, { clear });
    slot += 1;
  });
  return pdfToBuffer(doc);
}

// Table tents (Wes, 2026-12-03): small coaster-style tents on Avery 5302 for
// tables and counters, `copies` per store, several stores on a sheet, from any
// of its 4 spots. The link is the store's plain window code (a scan saves the
// store and signs the person up through its App Clip). The drawing is
// services/tentCardArt.js.
const MAX_TENT_COPIES = 100;
const MAX_TENTS = 200; // 50 sheets
async function renderTentCards(venues, { startAt = 1, copies = 1 } = {}) {
  const { entries, start } = sheetEntries(venues, {
    startAt, copies, maxCopies: MAX_TENT_COPIES, perSheet: tentCardArt.TENTS_PER_SHEET,
    url: (code) => rewardService.stickerUrl(code), maxTotal: MAX_TENTS
  });
  const page = GEOMETRY.stickers.page;
  const doc = new PDFDocument({ size: page, margin: 0, autoFirstPage: false });
  const header = () => doc.fillColor(GUIDE_TEXT).font('Helvetica').fontSize(7)
    .text(`${tentCardArt.TENT_SHEET.label} · print at 100% / Actual size · try one on plain paper first`,
      0, 0.55 * IN, { width: page[0], align: 'center', lineBreak: false });
  let slot = 0;
  entries.forEach((entry, i) => {
    if (i === 0) { doc.addPage(); slot = start - 1; header(); }
    else if (slot >= tentCardArt.TENTS_PER_SHEET) { doc.addPage(); slot = 0; header(); }
    const { x, y } = tentCardArt.tentPosition(slot);
    tentCardArt.drawTentCard(doc, x, y, entry.url, entry.name);
    slot += 1;
  });
  return pdfToBuffer(doc);
}

// Cup sleeve labels (Wes, 2026-12-16): the tents' sayings for someone holding
// the cup, on Avery 5163 (2 × 4 in, 10 per sheet), to stick on blank sleeves.
// Each carries the store's window code; a store's labels alternate the two
// sayings. The drawing is services/sleeveLabelArt.js.
const MAX_SLEEVE_COPIES = 100;
const MAX_SLEEVE_LABELS = 400; // 40 sheets
async function renderSleeveLabels(venues, { startAt = 1, copies = 1 } = {}) {
  const { entries, start } = sheetEntries(venues, {
    startAt, copies, maxCopies: MAX_SLEEVE_COPIES, perSheet: sleeveLabelArt.SLEEVES_PER_SHEET,
    url: (code) => rewardService.stickerUrl(code), maxTotal: MAX_SLEEVE_LABELS
  });
  const page = GEOMETRY.stickers.page;
  const doc = new PDFDocument({ size: page, margin: 0, autoFirstPage: false });
  // The sheet's top margin is only ½ in: the note sits above the first row
  const header = () => doc.fillColor(GUIDE_TEXT).font('Helvetica').fontSize(7)
    .text(`${sleeveLabelArt.SLEEVE_SHEET.label} · print at 100% / Actual size · try one on plain paper first`,
      0, 0.22 * IN, { width: page[0], align: 'center', lineBreak: false });
  let slot = 0;
  entries.forEach((entry, i) => {
    if (i === 0) { doc.addPage(); slot = start - 1; header(); }
    else if (slot >= sleeveLabelArt.SLEEVES_PER_SHEET) { doc.addPage(); slot = 0; header(); }
    const { x, y } = sleeveLabelArt.sleevePosition(slot);
    sleeveLabelArt.drawSleeveLabel(doc, x, y, entry.url, entry.name, sleeveLabelArt.sleeveSide(entry.copy));
    slot += 1;
  });
  return pdfToBuffer(doc);
}

async function renderPDF(venue, rawOptions) {
  const { kind, format, qrInches } = printOptions(rawOptions);
  const code = codeFor(kind, venue);
  if (format === 'stickers') return renderStickerSheet(code);
  const qr = qrCode(code);
  const qrPt = qrInches * IN;
  const geo = GEOMETRY[format];
  const [faceW, faceH] = geo.face || geo.page;
  // The hero's shape on this format's face, fetched at ~300 dpi
  const wide = faceW / faceH > 1.6;
  const heroPt = wide ? [faceW * 0.4, faceH] : [faceW, faceH * 0.4];
  const cover = await coverJPEG(venue, Math.min(2400, heroPt[0] / IN * 300), Math.min(2400, heroPt[1] / IN * 300));
  const doc = new PDFDocument({ size: geo.page, margin: 0 });
  const args = { venue, kind, qr, qrPt, cover };

  if (format === 'sign') {
    const [W, H] = geo.face;
    doc.save(); doc.translate(SAFE, SAFE); drawFace(doc, { ...args, W, H }); doc.restore();
  } else if (format === 'card') {
    const [W, H] = geo.page;
    drawFace(doc, { ...args, W, H });
  } else if (format === 'tent') {
    const [faceW, faceH] = geo.face;
    drawTent(doc, args, faceW, faceH, SAFE, SAFE);
  } else { // smallTent: a 4 in wide strip centred on the sheet, cut out, fold in the middle
    const [pageW, pageH] = geo.page;
    const [faceW, faceH] = geo.face;
    const x = (pageW - faceW) / 2;
    drawTent(doc, args, faceW, faceH, x, SAFE);
    cutGuide(doc, x, 0, x, pageH); cutGuide(doc, x + faceW, 0, x + faceW, pageH);
    doc.fillColor(GUIDE_TEXT).font('Helvetica').fontSize(7)
      .text('cut along the dotted lines', x + faceW + 6, pageH / 2 - 4, { width: pageW - x - faceW - 8 });
    // The fold, labelled in the margin beside it rather than on the face
    doc.moveTo(x - 14, pageH / 2).lineTo(x - 4, pageH / 2).strokeColor(GUIDE).lineWidth(0.5).stroke();
    doc.fillColor(GUIDE_TEXT).font('Helvetica').fontSize(7)
      .text('fold here', 4, pageH / 2 - 3.5, { width: x - 22, align: 'right' });
  }
  return pdfToBuffer(doc);
}

const formatLabel = { sign: 'sign', tent: 'table tent', smallTent: 'small table tent', card: 'counter card 4x6', stickers: 'stickers' };
const fileName = (venue, options) => {
  const { kind, format, qr } = printOptions(options);
  const safeName = String(venue.venueName || 'store').replace(/[^\w -]/g, '').trim() || 'store';
  if (format === 'stickers') return `${safeName} - ${kind} stickers - Avery 22805.pdf`;
  return `${safeName} - ${kind} ${formatLabel[format]} - ${QR_INCHES[qr]}in QR.pdf`;
};

// The email flows' names, unchanged
const windowSignPDF = (venue) => renderPDF(venue, { kind: 'window', format: 'sign', qr: 'large' });
const registerCardPDF = (venue) => renderPDF(venue, { kind: 'register', format: 'card', qr: 'medium' });
const tableTentPDF = (venue) => renderPDF(venue, { kind: 'register', format: 'tent', qr: 'medium' });

module.exports = {
  renderPDF, renderStoreStickers, renderCoasterStickers, renderTotemLabels, renderTableStickers, renderTentCards, renderSleeveLabels, roundLabelStock, totemUrl,
  MAX_TENT_COPIES, MAX_TENTS, MAX_SLEEVE_COPIES, MAX_SLEEVE_LABELS,
  TOTEM_LABELS_PER_SHEET, MAX_TOTEM_LABELS, MAX_TABLE_COPIES, MAX_ROUND_LABELS, TOTEM_SHEET, TOTEM_TAG, printOptions, fileName, KINDS, FORMATS, QR_INCHES,
  STICKERS_PER_SHEET, MAX_STORE_STICKERS, COASTER_STICKERS_PER_SHEET, MAX_COASTERS, MAX_COASTER_STORES, STICKER_SHEETS,
  windowSignPDF, registerCardPDF, tableTentPDF
};
