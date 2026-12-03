// Small table / counter tents on Avery 5302 (Wes, 2026-12-03): "simple like the
// coasters", one store's own code (its App Clip), for tables and counters.
// usage: node make.js <url> <store name> <out.pdf>
//   e.g. node make.js https://api.favcircles.com/s/FHVMPK "Caffeena Coffee House" out/caffeena.pdf
//
// The sheet (from Avery's own blank template U-0296-01, portrait letter):
// 4 tents, 2 across × 2 down. A tent is 3½ in wide × 4 in tall flat and folds
// across the middle on the score into two 3½ × 2 in faces. Columns start ½ in
// and 4½ in from the left; rows 1¼ in and 5¾ in from the top. Print-to-the-edge:
// colour runs ⅛ in past the perforation. The top face is printed upside down so
// it reads upright once folded.
//
// Face A is the coaster's hook ("You're sitting in someone's favorite place."),
// face B its other side ("Leave your mark.") with the store's name.
const B = require('path').join(__dirname, '../../../backend');
const PDFDocument = require(B + '/node_modules/pdfkit');
const QRCode = require(B + '/node_modules/qrcode');
const { drawModules } = require(B + '/services/roundLabelArt');
const fs = require('fs');
const path = require('path');

const [url, storeName, outFile] = process.argv.slice(2);
if (!url || !storeName || !outFile) { console.error('usage: node make.js <url> <store name> <out.pdf>'); process.exit(2); }

const IN = 72;
const SHEET = { cols: [0.5 * IN, 4.5 * IN], rows: [1.25 * IN, 5.75 * IN], w: 3.5 * IN, face: 2 * IN, bleed: 0.125 * IN };
const INK = '#111317', GOLD = '#F6C945', BLUE = '#3F8FDB', MIST = '#C9D3DF';
const SERIF = B + '/assets/fonts/Gelasio-Bold.ttf';
const AVENIR = '/System/Library/Fonts/Avenir Next.ttc'; // the coasters' sans

const modules = QRCode.create(url, { errorCorrectionLevel: 'M' }).modules;

function fonts(doc) {
  doc.registerFont('serif', SERIF);
  doc.registerFont('sans', AVENIR, 'AvenirNext-Medium');
  doc.registerFont('sans-bold', AVENIR, 'AvenirNext-DemiBold');
}

/** The map pin from the coasters, `h` tall, its tip at (x, y + h). */
function pin(doc, x, y, h, color) {
  const s = h / 62;
  doc.save().translate(x, y).scale(s);
  doc.path('M22 0C9.85 0 0 9.85 0 22c0 16.5 22 40 22 40s22-23.5 22-40C44 9.85 34.15 0 22 0z').fill(color);
  doc.circle(22, 21, 8).fill(INK);
  doc.restore();
}

/** Shrinks `size` until `text` fits `width` (never below `min`), then cuts it short. */
function fit(doc, font, text, width, size, min) {
  let s = size;
  doc.font(font);
  while (s > min && doc.fontSize(s).widthOfString(text) > width) s -= 0.25;
  let t = text;
  while (t.length > 3 && doc.fontSize(s).widthOfString(t) > width) t = t.slice(0, -2).trimEnd() + '…';
  return { text: t, size: s };
}

/** One 3½ × 2 in face with its top-left corner at (0, 0). */
function drawFace(doc, face) {
  const W = SHEET.w, H = SHEET.face;
  const pad = 13;
  // The code: black on a white tile at the right, as on the coasters
  const tile = 84, q = 70;
  const tx = W - pad - tile, ty = 17;
  doc.roundedRect(tx, ty, tile, tile, 7).fill('#FFFFFF');
  drawModules(doc, modules, tx + (tile - q) / 2, ty + (tile - q) / 2, q, '#000000');
  doc.font('sans-bold').fontSize(9).fillColor('#FFFFFF')
    .text('Scan to save.', tx - 10, ty + tile + 8, { width: tile + 20, align: 'center', lineBreak: false });

  const left = pad + 2, room = tx - left - 10;
  if (face === 'A') {
    doc.font('sans-bold').fontSize(6.5).fillColor(GOLD).text('PSST.', left, 20, { characterSpacing: 2.6, lineBreak: false });
    doc.font('serif').fontSize(15.5).fillColor('#FFFFFF').text('You’re sitting in', left, 35, { lineBreak: false });
    doc.fillColor(GOLD).text('someone’s', left, 53.5, { lineBreak: false });
    doc.text('favorite place.', left, 72, { lineBreak: false });
    doc.font('sans').fontSize(9).fillColor(MIST).text('Is it one of yours?', left, 96.5, { lineBreak: false });
  } else {
    doc.font('serif').fontSize(19).fillColor('#FFFFFF').text('Leave your', left, 19, { lineBreak: false });
    doc.fillColor(GOLD).text('mark.', left, 40, { lineBreak: false });
    doc.font('sans').fontSize(9).fillColor(MIST).text('Love it here? Save', left, 69, { lineBreak: false });
    const name = fit(doc, 'sans-bold', storeName, room, 11, 8);
    doc.font('sans-bold').fontSize(name.size).fillColor('#FFFFFF').text(name.text, left, 81.5, { lineBreak: false });
    doc.font('sans').fontSize(9).fillColor(MIST).text('to your map.', left, 97, { lineBreak: false });
  }
  // FavCircles, bottom left
  pin(doc, left, H - 27.5, 12, BLUE);
  doc.font('sans-bold').fontSize(11).fillColor('#FFFFFF').text('FavCircles', left + 12.5, H - 28, { lineBreak: false });
}

/** One tent with its top-left (flat) corner at (x, y): face B upside down over face A. */
function drawTent(doc, x, y) {
  const { w, face, bleed } = SHEET;
  doc.rect(x - bleed, y - bleed, w + bleed * 2, face * 2 + bleed * 2).fill(INK);
  doc.save().translate(x + w, y + face).rotate(180); drawFace(doc, 'B'); doc.restore();
  doc.save().translate(x, y + face); drawFace(doc, 'A'); doc.restore();
}

function sheet() {
  const doc = new PDFDocument({ size: 'LETTER', margin: 0, info: { Title: `${storeName} · table tents (Avery 5302)` } });
  fonts(doc);
  doc.font('sans').fontSize(7).fillColor('#718096').text(
    `${storeName} · Avery 5302 small tent cards · print at 100% / Actual size, card stock setting, one sheet at a time`,
    0, 0.55 * IN, { width: 8.5 * IN, align: 'center', lineBreak: false });
  for (const y of SHEET.rows) for (const x of SHEET.cols) drawTent(doc, x, y);
  return doc;
}

/** Both faces enlarged, upright, to look at on a screen. */
function preview() {
  const S = 2.6, W = SHEET.w * S, H = SHEET.face * S, gap = 28;
  const doc = new PDFDocument({ size: [W + gap * 2, H * 2 + gap * 3 + 34], margin: 0 });
  fonts(doc);
  doc.rect(0, 0, doc.page.width, doc.page.height).fill('#E9E4DB');
  ['A', 'B'].forEach((f, i) => {
    const y = gap + i * (H + gap + 17);
    doc.save().translate(gap, y).scale(S);
    doc.rect(0, 0, SHEET.w, SHEET.face).fill(INK);
    drawFace(doc, f);
    doc.restore();
    doc.font('sans').fontSize(11).fillColor('#4A5568').text(
      f === 'A' ? 'One side (3½ × 2 in, shown enlarged)' : 'The other side', gap, y + H + 6, { lineBreak: false });
  });
  return doc;
}

const save = (doc, file) => new Promise((resolve) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const out = fs.createWriteStream(file);
  doc.pipe(out); out.on('finish', resolve); doc.end();
});

(async () => {
  await save(sheet(), outFile);
  await save(preview(), outFile.replace(/\.pdf$/, '-preview.pdf'));
  const n = modules.size;
  console.log(`${url}: ${n}×${n} code, dots ${(70 / 72 * 25.4 / n).toFixed(2)} mm`);
})();
