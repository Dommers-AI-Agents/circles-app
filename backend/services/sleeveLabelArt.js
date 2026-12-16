// Cup sleeve labels on Avery 5163 (Wes, 2026-12-16: "Can we print sleeves at
// home?"): a home printer can't feed a sleeve, so the art prints on 2 × 4 in
// shipping labels that go on blank kraft sleeves, one per sleeve.
//
// The sheet (portrait Letter): 10 labels, 2 across × 5 down, each 4 in wide ×
// 2 in tall. Columns start 5/32 in and 4 11/32 in from the left (a 3/16 in
// gutter); rows start ½ in from the top and touch.
//
// A label is one face of the table tent (tentCardArt), 4 in wide, said to
// someone holding the cup. A store's labels alternate the two sayings: side 1
// "You're holding someone's favorite coffee. Is <store> one of yours?", side 2
// "Leave your mark. Love it here? Save <store> to your map." Both carry the
// store's window code and "Scan to save."
//
// Everything is in PDF points. Nothing here reads the database. Used by the
// app's "Cup sleeve labels" print (printAssetService.renderSleeveLabels).
const QRCode = require('qrcode');
const { drawTentFace } = require('./tentCardArt');

const IN = 72;
const SLEEVE_SHEET = {
  label: 'Avery 5163 shipping labels (2 × 4 in, 10 per sheet)',
  file: 'Avery 5163',
  cols: 2, rows: 5,
  x: [0.15625 * IN, 4.34375 * IN],                       // each column's left edge
  y: [0.5, 2.5, 4.5, 6.5, 8.5].map((inches) => inches * IN), // each row's top edge
  width: 4 * IN,
  height: 2 * IN
};
const SLEEVES_PER_SHEET = SLEEVE_SHEET.cols * SLEEVE_SHEET.rows;
const SLEEVE_HOOK = ['You’re holding', 'someone’s', 'favorite coffee.'];

/** Which saying a store's `copy`-th label (0 first) carries: they alternate, side 1 first. */
const sleeveSide = (copy) => (copy % 2 === 0 ? 'A' : 'B');

/** One label with its top-left corner at (x, y), opening `url` (the store's window code). */
function drawSleeveLabel(doc, x, y, url, name, side = 'A') {
  const modules = QRCode.create(url, { errorCorrectionLevel: 'M' }).modules;
  doc.save().translate(x, y);
  const shown = drawTentFace(doc, side, modules, name, { width: SLEEVE_SHEET.width, hook: SLEEVE_HOOK });
  doc.restore();
  return { modules: modules.size, name: shown, side };
}

/** The top-left corner of label `slot` (0 is top left, then across, then down). */
function sleevePosition(slot) {
  return { x: SLEEVE_SHEET.x[slot % SLEEVE_SHEET.cols], y: SLEEVE_SHEET.y[Math.floor(slot / SLEEVE_SHEET.cols)] };
}

module.exports = { SLEEVE_SHEET, SLEEVES_PER_SHEET, SLEEVE_HOOK, sleeveSide, drawSleeveLabel, sleevePosition };
