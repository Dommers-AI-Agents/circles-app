// Coffee cup sleeve art for one store (Wes, 2026-12-16: "create for me a design for coffee cup sleeves").
// Same voice as the coasters and table tents, said to someone holding the cup:
// side 1 "You're holding someone's favorite coffee. Is it one of yours?", side 2
// "Leave your mark. Love it here? Save <store> to your map." Each side carries the
// store's own code (its App Clip) and "Scan to save."
//
// Sleeve printers print a small imprint on each side of a kraft sleeve, usually one ink.
// So the art is a 3 × 2.5 in imprint per side, vector, and comes two ways:
//   -1color  everything black (the cheapest print)
//   -2color  black plus white (gold does not show on kraft)
// Ask the printer for their imprint size; SIZE below is the only thing to change.
//
// usage: node make.js <url> <store name> <out base>
//   e.g. node make.js https://api.favcircles.com/s/FHVMPK "Caffeena Coffee House" out/caffeena-coffee-house
// Writes <base>-side1-1color.pdf, -side2-1color.pdf, -side1-2color.pdf, -side2-2color.pdf
// and <base>-preview.pdf (both sides on a kraft sleeve, not for print).
const B = require('path').join(__dirname, '../../backend');
const PDFDocument = require(B + '/node_modules/pdfkit');
const QRCode = require(B + '/node_modules/qrcode');
const { drawModules } = require(B + '/services/roundLabelArt');
const { fitLine } = require(B + '/services/tentCardArt');
const fs = require('fs');
const path = require('path');

const [url, storeName, outBase] = process.argv.slice(2);
if (!url || !storeName || !outBase) { console.error('usage: node make.js <url> <store name> <out base>'); process.exit(2); }

const SIZE = { w: 3 * 72, h: 2.5 * 72 };   // the imprint, in points
const SERIF = B + '/assets/fonts/Gelasio-Bold.ttf';
const INK = '#000000', WHITE = '#FFFFFF', KRAFT = '#C9A27A';
const QR = 64;                              // 0.89 in of dots
const CLEAR = 14;                           // nothing printed this close to the code (its quiet zone): reads on a curved cup at arm's length
const PAD = 10;
const modules = QRCode.create(url, { errorCorrectionLevel: 'M' }).modules;

function pin(doc, x, y, h, color, hole) {
  const s = h / 62;
  doc.save().translate(x, y).scale(s);
  doc.path('M22 0C9.85 0 0 9.85 0 22c0 16.5 22 40 22 40s22-23.5 22-40C44 9.85 34.15 0 22 0z').fill(color);
  doc.circle(22, 21, 8).fill(hole);
  doc.restore();
}

/** One side with its top-left corner at (0, 0). `accent` is the second ink (or black); `paper` shows through the pin. */
function side(doc, which, accent, paper) {
  const { w, h } = SIZE;
  const left = PAD;
  const qx = w - PAD - QR, qy = h - PAD - QR - 13;
  drawModules(doc, modules, qx, qy, QR, INK);
  doc.font('Helvetica-Bold').fontSize(9).fillColor(INK)
    .text('Scan to save.', qx - 10, qy + QR + 5, { width: QR + 20, align: 'center', lineBreak: false });
  const room = qx - left - CLEAR;
  if (which === 1) {
    doc.font('Helvetica-Bold').fontSize(7).fillColor(accent).text('PSST.', left, PAD, { characterSpacing: 2.8, lineBreak: false });
    doc.font(SERIF).fontSize(17).fillColor(INK).text('You’re holding', left, 22, { lineBreak: false });
    doc.fillColor(accent).text('someone’s', left, 41, { lineBreak: false });
    doc.text('favorite coffee.', left, 60, { lineBreak: false });
    doc.font('Helvetica').fontSize(10.5).fillColor(INK).text('Is it one', left, 112, { lineBreak: false });
    doc.text('of yours?', left, 125, { lineBreak: false });
  } else {
    doc.font(SERIF).fontSize(27).fillColor(INK).text('Leave your', left, PAD - 2, { lineBreak: false });
    doc.fillColor(accent).text('mark.', left, 38, { lineBreak: false });
    doc.font('Helvetica').fontSize(10).fillColor(INK).text('Love it here? Save', left, 86, { lineBreak: false });
    const name = fitLine(storeName, {
      measure: (t, s) => doc.font('Helvetica-Bold').fontSize(s).widthOfString(t), width: room, size: 11, minSize: 7.5
    });
    doc.font('Helvetica-Bold').fontSize(name.size).fillColor(INK).text(name.text, left, 100 + (11 - name.size) * 0.8, { lineBreak: false });
    doc.font('Helvetica').fontSize(10).fillColor(INK).text('to your map.', left, 115, { lineBreak: false });
  }
  pin(doc, left, h - PAD - 14, 13, INK, paper);
  doc.font('Helvetica-Bold').fontSize(12).fillColor(INK).text('FavCircles', left + 13, h - PAD - 13, { lineBreak: false });
}

const save = (doc, file) => new Promise((resolve) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const out = fs.createWriteStream(file);
  doc.pipe(out); out.on('finish', resolve); doc.end();
});

function art(which, accent) {
  const doc = new PDFDocument({ size: [SIZE.w, SIZE.h], margin: 0 });
  side(doc, which, accent, '#FFFFFF');
  return doc;
}

/** Both sides on a kraft sleeve shape, in each ink option. Not for print. */
function preview() {
  const S = 1.7, sw = 330 * S, sh = 215 * S, gap = 34;
  const doc = new PDFDocument({ size: [sw * 2 + gap * 3, (sh + 46) * 2 + gap * 2], margin: 0 });
  doc.rect(0, 0, doc.page.width, doc.page.height).fill('#ECE7DC');
  [['One ink (black)', INK], ['Two inks (black and white)', WHITE]].forEach(([label, accent], row) => {
    [1, 2].forEach((which, col) => {
      const x = gap + col * (sw + gap), y = gap + row * (sh + 46 + gap / 2);
      // The sleeve: wider at the top, its edges bowed like a flattened cone
      const inset = sw * 0.055, bow = sh * 0.07;
      doc.save();
      doc.moveTo(x, y + bow).quadraticCurveTo(x + sw / 2, y - bow * 0.2, x + sw, y + bow)
        .lineTo(x + sw - inset, y + sh).quadraticCurveTo(x + sw / 2, y + sh - bow * 1.1, x + inset, y + sh).closePath().fill(KRAFT);
      doc.restore();
      doc.save().translate(x + (sw - SIZE.w * S) / 2, y + (sh - SIZE.h * S) / 2 + 2).scale(S);
      side(doc, which, accent, KRAFT);
      doc.restore();
      doc.font('Helvetica').fontSize(13).fillColor('#4A5568')
        .text(`${label} · side ${which}`, x, y + sh + 10, { lineBreak: false });
    });
  });
  return doc;
}

(async () => {
  for (const [tag, accent] of [['1color', INK], ['2color', WHITE]]) {
    await save(art(1, accent), `${outBase}-side1-${tag}.pdf`);
    await save(art(2, accent), `${outBase}-side2-${tag}.pdf`);
  }
  await save(preview(), `${outBase}-preview.pdf`);
})();
