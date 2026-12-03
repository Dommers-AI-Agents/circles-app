// Small table / counter tents on Avery 5302 (Wes, 2026-12-03), for one store, from the Mac.
// The real one prints from the app: Sticker Venues → QR button → "Table tents for several stores…"
// (backend/services/tentCardArt.js is the drawing; this script only lays it out).
// usage: node make.js <url> <store name> <out.pdf>
//   e.g. node make.js https://api.favcircles.com/s/FHVMPK "Caffeena Coffee House" out/caffeena.pdf
// Writes the sheet (4 tents) and <out>-preview.pdf (both faces, upright, enlarged).
const B = require('path').join(__dirname, '../../../backend');
const PDFDocument = require(B + '/node_modules/pdfkit');
const QRCode = require(B + '/node_modules/qrcode');
const { TENT_SHEET, TENTS_PER_SHEET, TENT_CARD, drawTentFace, drawTentCard, tentPosition } = require(B + '/services/tentCardArt');
const fs = require('fs');
const path = require('path');

const [url, storeName, outFile] = process.argv.slice(2);
if (!url || !storeName || !outFile) { console.error('usage: node make.js <url> <store name> <out.pdf>'); process.exit(2); }

function sheet() {
  const doc = new PDFDocument({ size: 'LETTER', margin: 0 });
  doc.font('Helvetica').fontSize(7).fillColor('#718096').text(
    `${storeName} · ${TENT_SHEET.label} · print at 100% / Actual size · try one on plain paper first`,
    0, 0.55 * 72, { width: 8.5 * 72, align: 'center', lineBreak: false });
  for (let slot = 0; slot < TENTS_PER_SHEET; slot++) {
    const { x, y } = tentPosition(slot);
    drawTentCard(doc, x, y, url, storeName);
  }
  return doc;
}

function preview() {
  const S = 2.6, W = TENT_SHEET.width * S, H = TENT_SHEET.face * S, gap = 28;
  const modules = QRCode.create(url, { errorCorrectionLevel: 'M' }).modules;
  const doc = new PDFDocument({ size: [W + gap * 2, H * 2 + gap * 3 + 34], margin: 0 });
  doc.rect(0, 0, doc.page.width, doc.page.height).fill('#E9E4DB');
  ['A', 'B'].forEach((face, i) => {
    const y = gap + i * (H + gap + 17);
    doc.save().translate(gap, y).scale(S);
    doc.rect(0, 0, TENT_SHEET.width, TENT_SHEET.face).fill(TENT_CARD.ink);
    drawTentFace(doc, face, modules, storeName);
    doc.restore();
    doc.font('Helvetica').fontSize(11).fillColor('#4A5568').text(
      face === 'A' ? 'One side (3½ × 2 in, shown enlarged)' : 'The other side', gap, y + H + 6, { lineBreak: false });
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
})();
