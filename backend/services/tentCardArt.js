// Small table / counter tents on Avery 5302 (Wes, 2026-12-03): "simple like the
// coasters", carrying one store's own code (its App Clip), for tables and
// counters, so someone sitting there saves the place and joins.
//
// The sheet, from Avery's own blank template (U-0296-01, portrait Letter):
// 4 tents, 2 across × 2 down. A tent is 3½ in wide × 4 in tall flat and folds
// on the score across its middle into two 3½ × 2 in faces. Columns start ½ in
// and 4½ in from the left; rows 1¼ in and 5¾ in from the top. It is
// print-to-the-edge: colour runs ⅛ in past the perforation. The top face is
// drawn upside down so it reads upright once folded.
//
// Both faces name the store in the headline (Wes, 2026-12-10): face A is the
// coaster's hook made the store's ("<Store> is someone's favorite place."),
// face B the ask ("Save <Store> to your map.").
// White, for the white card stock (Wes, 2026-12-05: "Since I'm printing them on
// a white card, make the background white"): dark words, a deeper gold that
// reads on white, the black code straight on the card. (It began as the
// drink-ring coaster's charcoal and gold.)
//
// Everything is in PDF points. Nothing here reads the database. Used by the
// app's "Table tents" print (printAssetService.renderTentCards) and the Mac
// script (Marketing/table-tents/avery-5302/make.js).
const path = require('path');
const QRCode = require('qrcode');
const { drawModules } = require('./roundLabelArt');

const IN = 72;
const TENT_SHEET = {
  label: 'Avery 5302 small tent cards (3½ × 2 in, 4 per sheet)',
  file: 'Avery 5302',
  cols: 2, rows: 2,
  x: [0.5 * IN, 4.5 * IN],     // each column's left edge
  y: [1.25 * IN, 5.75 * IN],   // each row's top edge (the flat tent's)
  width: 3.5 * IN,
  face: 2 * IN,                // one face's height; the fold is between the two
  bleed: 0.125 * IN
};
const TENTS_PER_SHEET = TENT_SHEET.cols * TENT_SHEET.rows;

const TENT_CARD = {
  ink: '#111317', gold: '#B7791F', blue: '#3F8FDB', mist: '#5B6573',
  serif: path.join(__dirname, '../assets/fonts/Gelasio-Bold.ttf'),
  sans: 'Helvetica', sansBold: 'Helvetica-Bold',
  pad: 13,
  tile: 84,          // the square the code sits in (no fill on white)
  qr: 70,            // the dark modules span this: 0.97 in
  nameSize: 15.5,   // the headline lines, and the store's name when it fits
  oneLineMin: 11,    // below this a name goes on two lines instead
  twoLineSize: 12.5,
  minNameSize: 8.5,
  noName: 'this place'
};

const ELLIPSIS = '…';

/**
 * The store's name at the largest size (from `size` down to `minSize`) that
 * fits `width`; when even `minSize` is too wide it is cut short with an
 * ellipsis. `measure(text, size)` gives the width. Pure: the tests pass their own.
 */
function fitLine(text, { measure, width, size, minSize }) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return { text: '', size };
  let s = size;
  while (s > minSize && measure(clean, s) > width) s = Math.max(minSize, s - 0.25);
  if (measure(clean, s) <= width) return { text: clean, size: s };
  const chars = [...clean];
  while (chars.length > 1) {
    chars.pop();
    const kept = chars.join('').trimEnd();
    if (measure(kept + ELLIPSIS, s) <= width) return { text: kept + ELLIPSIS, size: s };
  }
  return { text: chars.join(''), size: s };
}

/**
 * The store's name as a headline: one line when it fits at `oneLineMin` or
 * larger; otherwise two lines, split between words where the longer line is
 * shortest, at the largest size from `twoLineSize` down to `minSize` that
 * fits. A name too long even for that is one line cut short (fitLine). Pure.
 */
function fitName(text, { measure, width, size, oneLineMin, twoLineSize, minSize }) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return { lines: [], size };
  const one = fitLine(clean, { measure, width, size, minSize: oneLineMin });
  if (one.text === clean) return { lines: [clean], size: one.size };
  const words = clean.split(' ');
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const pair = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const widest = Math.max(measure(pair[0], 10), measure(pair[1], 10));
    if (!best || widest < best.widest) best = { pair, widest };
  }
  if (best) {
    for (let s = twoLineSize; s >= minSize; s -= 0.25) {
      if (Math.max(measure(best.pair[0], s), measure(best.pair[1], s)) <= width) return { lines: best.pair, size: s };
    }
  }
  const cut = fitLine(clean, { measure, width, size: minSize, minSize });
  return { lines: [cut.text], size: cut.size };
}

/** The coasters' map pin, `h` tall, its top-left corner at (x, y). */
function drawPin(doc, x, y, h, color) {
  const s = h / 62;
  doc.save().translate(x, y).scale(s);
  doc.path('M22 0C9.85 0 0 9.85 0 22c0 16.5 22 40 22 40s22-23.5 22-40C44 9.85 34.15 0 22 0z').fill(color);
  doc.circle(22, 21, 8).fill('#FFFFFF');
  doc.restore();
}

/** One 3½ × 2 in face ('A' or 'B') with its top-left corner at (0, 0). */
function drawTentFace(doc, face, modules, name) {
  const C = TENT_CARD;
  const W = TENT_SHEET.width, H = TENT_SHEET.face;
  // The code: black, straight on the white card, at the right
  const tx = W - C.pad - C.tile, ty = 17;
  drawModules(doc, modules, tx + (C.tile - C.qr) / 2, ty + (C.tile - C.qr) / 2, C.qr, '#000000');
  doc.font(C.sansBold).fontSize(9).fillColor(C.ink)
    .text('Scan to save.', tx - 10, ty + C.tile + 9, { width: C.tile + 20, align: 'center', lineBreak: false });

  const left = C.pad + 2;
  const room = tx - left - 10;
  // The store's name is a headline line on BOTH faces (Wes, 2026-12-10: "one
  // side doesn't say the stores name… The customer should be associating the
  // card with the store they know"). It shrinks to fit beside the code, and
  // sits on the same baseline as a full-size line would.
  const headline = (text, y, color) => doc.font(C.serif).fontSize(C.nameSize).fillColor(color)
    .text(text, left, y, { lineBreak: false });
  const fitted = fitName(name || (face === 'B' ? C.noName : ''), {
    measure: (t, s) => doc.font(C.serif).fontSize(s).widthOfString(t),
    width: room, size: C.nameSize, oneLineMin: C.oneLineMin, twoLineSize: C.twoLineSize, minSize: C.minNameSize
  });
  const two = fitted.lines.length === 2;
  // A two-line name takes the kicker's room
  if (!two) {
    doc.font(C.sansBold).fontSize(6.5).fillColor(C.gold)
      .text(face === 'A' ? 'PSST.' : 'LOVE IT HERE?', left, 20.5, { characterSpacing: 2.6, lineBreak: false });
  }
  // The name's last line sits on the baseline a full-size line at `y` would
  const nameAt = (y, color) => {
    const last = y + (C.nameSize - fitted.size) * 0.85;
    doc.font(C.serif).fontSize(fitted.size).fillColor(color);
    fitted.lines.forEach((line, i) => doc.text(line, left,
      last - (fitted.lines.length - 1 - i) * fitted.size * 1.15, { lineBreak: false }));
  };
  const small = (text) => doc.font(C.sans).fontSize(9).fillColor(C.mist).text(text, left, 97.5, { lineBreak: false });
  const shown = fitted.lines.join(' ');
  if (face === 'A') {
    if (fitted.lines.length) {
      nameAt(35, C.ink);
      headline('is someone’s', 53.5, C.gold);
    } else {
      headline('You’re sitting in', 35, C.ink);
      headline('someone’s', 53.5, C.gold);
    }
    headline('favorite place.', 72, C.gold);
    small('Is it one of yours?');
  } else {
    headline('Save', two ? 17 : 35, C.ink);
    nameAt(53.5, C.gold);
    headline('to your map.', 72, C.ink);
    small('Leave your mark.');
  }
  drawPin(doc, left, H - 27.5, 12, C.blue);
  doc.font(C.sansBold).fontSize(11).fillColor(C.ink).text('FavCircles', left + 12.5, H - 26.5, { lineBreak: false });
  return shown;
}

/**
 * One tent with its flat top-left corner at (x, y), opening `url` (the store's
 * window code): face B upside down above the fold, face A below it.
 */
function drawTentCard(doc, x, y, url, name) {
  const { width, face } = TENT_SHEET;
  const modules = QRCode.create(url, { errorCorrectionLevel: 'M' }).modules;
  doc.save();
  // White card: nothing printed behind the faces or past the perforation
  doc.save().translate(x + width, y + face).rotate(180);
  const shown = drawTentFace(doc, 'B', modules, name);
  doc.restore();
  doc.save().translate(x, y + face);
  drawTentFace(doc, 'A', modules, name);
  doc.restore();
  doc.restore();
  return { modules: modules.size, name: shown };
}

/** The top-left corner of tent `slot` (0 is top left, then across, then down). */
function tentPosition(slot) {
  return { x: TENT_SHEET.x[slot % TENT_SHEET.cols], y: TENT_SHEET.y[Math.floor(slot / TENT_SHEET.cols)] };
}

module.exports = { TENT_SHEET, TENTS_PER_SHEET, TENT_CARD, fitLine, fitName, drawTentFace, drawTentCard, tentPosition };
