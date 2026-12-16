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
// Face A is the coaster's hook ("You're sitting in someone's favorite
// place.") and asks "Is <store> one of yours?"; face B is its other side
// ("Leave your mark.") with the store's name. Wes likes these sayings: keep
// them (2026-12-10, after a rewrite that put the name in the headlines).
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
  nameSize: 10.5,
  minNameSize: 7.5,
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

/** The coasters' map pin, `h` tall, its top-left corner at (x, y). */
function drawPin(doc, x, y, h, color) {
  const s = h / 62;
  doc.save().translate(x, y).scale(s);
  doc.path('M22 0C9.85 0 0 9.85 0 22c0 16.5 22 40 22 40s22-23.5 22-40C44 9.85 34.15 0 22 0z').fill(color);
  doc.circle(22, 21, 8).fill('#FFFFFF');
  doc.restore();
}

const TENT_HOOK = ['You’re sitting in', 'someone’s', 'favorite place.'];

/**
 * One 2 in tall face ('A' or 'B') with its top-left corner at (0, 0). A tent's
 * is 3½ in wide; the cup sleeve label (sleeveLabelArt) passes its own `width`
 * and face A's three `hook` lines.
 */
function drawTentFace(doc, face, modules, name, { width = TENT_SHEET.width, hook = TENT_HOOK } = {}) {
  const C = TENT_CARD;
  const W = width, H = TENT_SHEET.face;
  // The code: black, straight on the white card, at the right
  const tx = W - C.pad - C.tile, ty = 17;
  drawModules(doc, modules, tx + (C.tile - C.qr) / 2, ty + (C.tile - C.qr) / 2, C.qr, '#000000');
  doc.font(C.sansBold).fontSize(9).fillColor(C.ink)
    .text('Scan to save.', tx - 10, ty + C.tile + 9, { width: C.tile + 20, align: 'center', lineBreak: false });

  const left = C.pad + 2;
  const room = tx - left - 10;
  let shown = '';
  if (face === 'A') {
    // The question names the store (Wes, 2026-12-10: 'update the one side to
    // say "Is (store name) one of yours?"'). On one line when it fits; else
    // "Is <name>" over "one of yours?", with the words above moved up 4 pt.
    const clean = String(name || '').replace(/\s+/g, ' ').trim();
    const width = (t, font, size) => doc.font(font).fontSize(size).widthOfString(t);
    const isW = width('Is ', C.sans, 9), restW = width(' one of yours?', C.sans, 9);
    const oneLine = !clean || isW + width(clean, C.sansBold, 9) + restW <= room;
    const up = oneLine ? 0 : 4;
    doc.font(C.sansBold).fontSize(6.5).fillColor(C.gold).text('PSST.', left, 20.5 - up, { characterSpacing: 2.6, lineBreak: false });
    doc.font(C.serif).fontSize(15.5).fillColor(C.ink).text(hook[0], left, 35 - up, { lineBreak: false });
    doc.fillColor(C.gold).text(hook[1], left, 53.5 - up, { lineBreak: false });
    doc.text(hook[2], left, 72 - up, { lineBreak: false });
    const y = 97.5 - up * 1.5;
    if (!clean) {
      doc.font(C.sans).fontSize(9).fillColor(C.mist).text('Is it one of yours?', left, y, { lineBreak: false });
    } else {
      const line = oneLine ? { text: clean, size: 9 } : fitLine(clean, {
        measure: (t, s) => width(t, C.sansBold, s), width: room - isW, size: 9, minSize: C.minNameSize
      });
      shown = line.text;
      doc.font(C.sans).fontSize(9).fillColor(C.mist).text('Is ', left, y, { lineBreak: false });
      doc.font(C.sansBold).fontSize(line.size).fillColor(C.ink)
        .text(line.text, left + isW, y + (9 - line.size) * 0.8, { lineBreak: false });
      doc.font(C.sans).fontSize(9).fillColor(C.mist);
      if (oneLine) doc.text(' one of yours?', left + isW + width(clean, C.sansBold, 9), y, { lineBreak: false });
      else doc.font(C.sans).fontSize(9).text('one of yours?', left, y + 11, { lineBreak: false });
    }
  } else {
    doc.font(C.serif).fontSize(19).fillColor(C.ink).text('Leave your', left, 19, { lineBreak: false });
    doc.fillColor(C.gold).text('mark.', left, 40, { lineBreak: false });
    doc.font(C.sans).fontSize(9).fillColor(C.mist).text('Love it here? Save', left, 70, { lineBreak: false });
    const line = fitLine(name || C.noName, {
      measure: (t, s) => doc.font(C.sansBold).fontSize(s).widthOfString(t),
      width: room, size: C.nameSize, minSize: C.minNameSize
    });
    shown = line.text;
    doc.font(C.sansBold).fontSize(line.size).fillColor(C.ink).text(line.text, left, 82.5, { lineBreak: false });
    doc.font(C.sans).fontSize(9).fillColor(C.mist).text('to your map.', left, 97.5, { lineBreak: false });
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

module.exports = { TENT_SHEET, TENTS_PER_SHEET, TENT_CARD, TENT_HOOK, fitLine, drawTentFace, drawTentCard, tentPosition };
