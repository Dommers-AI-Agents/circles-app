// Round QR labels with words running round the edge (Wes, 2026-11-24).
//
// The Totem label: a plain white 1½ in circle, "TAP OR SCAN" over the top, the
// code in the middle, the store's name round the bottom; the words in navy
// (Wes, 2026-11-24: "do the writing in a different color and get rid of the red
// ring" — the red ring at the cut edge).
//
// The circle code (Wes, 2026-11-30: "can the QR code be a Circle?", then "make
// the QR code larger so its corners touch the circle. I do like the decorative
// background"): round dots, round corner eyes, a heart in the middle (error
// correction H covers it), the code's corners on a thin navy ring, and pale
// decorative dots filling the four gaps between the code and the ring. The
// square code is one switch away: ROUND_LABEL_QR_STYLE=square on the server.
// One drawing, used by the app's
// "Totem QR labels" sheet (printAssetService) and by the Mac scripts
// (Marketing/mascot/favvy-print/make-label.js). The table-sticker mock-ups
// (Marketing/table-sticker/make.js) use arcText from here too.
//
// Everything is in PDF points; MM converts. Nothing here reads the database.
const path = require('path');
const QRCode = require('qrcode');

const MM = 72 / 25.4;

/** 'circle' (default) or 'square': the server switch back to the plain code. */
function qrStyle() {
  return process.env.ROUND_LABEL_QR_STYLE === 'square' ? 'square' : 'circle';
}

// A ring of radius `ring` (stroke centre) and width `ringWidth`: the circle
// code's corners sit on the ring's inner edge.
const circleCodeSide = (ring, ringWidth) => (ring - ringWidth / 2) * Math.SQRT2;

const TOTEM_LABEL = {
  diameter: 38.1 * MM,        // 1½ in, Avery 8293 / Presta 94506
  qr: 19.5 * MM,              // the square code spans this, centred on the label
  ring: 13.5 * MM,            // circle code: ring radius (its outer edge 1.55 mm inside "TAP OR SCAN")
  ringWidth: 0.5 * MM,
  // The words live in a band between the code's corners and the cut edge:
  // 15.3 mm to 17.4 mm from the centre (the corners reach 13.8 mm, the cut
  // edge is at 19.05 mm, so a sheet printed 1 mm off still keeps its words).
  bandInner: 15.3 * MM,
  bandOuter: 17.4 * MM,
  font: 'Helvetica-Bold',
  size: 2.9 * MM,             // caps are 2.1 mm tall: the band's depth
  minSize: 2.0 * MM,          // a long name shrinks to this, then is cut short
  spacing: 0.25 * MM,
  top: 'TAP OR SCAN',
  topMaxAngle: 50,            // degrees either side of the top
  nameMaxAngle: 62,           // degrees either side of the bottom
  noName: 'FAVCIRCLES',       // a label that belongs to no store
  words: '#1A365D',           // navy, the Totem's Dark Blue
  ink: '#1d1b22',             // the code stays near-black: it has to scan
  halo: '#AEB6C4',            // decorative dots: pale enough that a camera ignores them
  heart: '#E0484F'
};
TOTEM_LABEL.circleQr = circleCodeSide(TOTEM_LABEL.ring, TOTEM_LABEL.ringWidth); // 18.7 mm

// The table sticker (Wes, 2026-11-24: "Do the 'Psst, regulars scan this' in the
// cream design"): the same 1½ in circle, plain cream, no ring (Wes, same day:
// "get rid of the red circle line"), navy words and code, "Psst…" over
// the top, the store's window code, "regulars scan this" round the bottom.
// Proportions from the mock-ups (Marketing/table-sticker/make.js, options A + D)
// with the code a little smaller so the bottom words clear its corners.
const TABLE_STICKER = {
  diameter: 38.1 * MM,
  bleed: 1 * MM,              // cream runs past the cut, so a sheet printed a little off shows no white edge
  qr: 18.5 * MM,
  ring: 13.3 * MM,            // circle code: ring outer edge stays below "Psst…" and the bottom words' tops
  ringWidth: 0.5 * MM,
  font: path.join(__dirname, '../assets/fonts/Gelasio-Bold.ttf'),
  top: 'Psst…',
  topRadius: 14.57 * MM,      // baseline; the letters stand outward from it
  topSize: 3.86 * MM,
  topSpacing: 0.075 * MM,
  bottom: 'regulars scan this',
  bottomRadius: 17.0 * MM,    // baseline; the letters stand inward from it
  bottomSize: 2.8 * MM,
  bottomSpacing: 0.06 * MM,
  cream: '#FFFBF0',
  navy: '#1A365D',
  halo: '#AEB6C4',
  heart: '#E0484F'
};
TABLE_STICKER.circleQr = circleCodeSide(TABLE_STICKER.ring, TABLE_STICKER.ringWidth); // 18.4 mm

const ELLIPSIS = '…';

/** Length of `text` along its baseline, from each glyph's width. */
function arcLength(widths, spacing) {
  if (!widths.length) return 0;
  return widths.reduce((a, b) => a + b, 0) + spacing * (widths.length - 1);
}

/**
 * The largest size (from `size` down to `minSize`) at which `text` fits an arc
 * `maxAngle` degrees either side of centre at `radius`; when even `minSize` is
 * too wide the text is cut short with an ellipsis. `measure(text, size)` gives
 * the glyph widths. Pure: the tests pass their own `measure`.
 */
function fitArcText(text, { measure, radius, maxAngle, size, minSize, spacing = 0 }) {
  const room = 2 * radius * maxAngle * Math.PI / 180;
  const fits = (t, s) => arcLength(measure(t, s), spacing) <= room;
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return { text: '', size };
  if (fits(clean, size)) return { text: clean, size };
  // Glyph widths are proportional to size (the gaps are not), so one
  // measurement gives the size that fits
  const widths = measure(clean, size);
  const gaps = spacing * (widths.length - 1);
  const scaled = size * (room - gaps) / arcLength(widths, 0) * 0.995;
  if (scaled >= minSize && fits(clean, scaled)) return { text: clean, size: scaled };
  if (fits(clean, minSize)) return { text: clean, size: minSize };
  const chars = [...clean];
  while (chars.length > 1) {
    chars.pop();
    const kept = chars.join('').trimEnd();
    if (!fits(kept + ELLIPSIS, minSize)) continue;
    // Prefer ending on a whole word when that keeps most of what fits
    const wholeWords = clean[kept.length] === ' ' ? kept : kept.slice(0, kept.lastIndexOf(' ') + 1).trimEnd();
    const text = wholeWords.length >= kept.length * 0.6 ? wholeWords : kept;
    return { text: text + ELLIPSIS, size: minSize };
  }
  return { text: chars.join(''), size: minSize };
}

/** PDFKit's glyph widths for `text` in the font and size given. */
function measureWith(doc, font) {
  return (text, size) => {
    doc.font(font).fontSize(size);
    return [...text].map((ch) => doc.widthOfString(ch));
  };
}

/**
 * Text along a circle, centred at the top (or bottom) of it, reading left to
 * right either way. `r` is the baseline's radius: at the top the letters stand
 * outward from it, at the bottom they stand inward (toward the centre).
 */
function arcText(doc, text, cx, cy, r, { font, size, color, bottom = false, spacing = 0 }) {
  doc.font(font).fontSize(size).fillColor(color);
  const asc = doc._font.ascender / 1000 * size;
  const widths = [...text].map((ch) => doc.widthOfString(ch) + spacing);
  const total = widths.reduce((a, b) => a + b, 0) - spacing;
  let at = -total / 2;
  [...text].forEach((ch, i) => {
    const w = widths[i] - spacing;
    const a = (at + w / 2) / r; // radians from the top (or bottom) centre
    at += widths[i];
    doc.save();
    if (bottom) {
      doc.translate(cx + r * Math.sin(a), cy + r * Math.cos(a)).rotate(-a * 180 / Math.PI);
    } else {
      doc.translate(cx + r * Math.sin(a), cy - r * Math.cos(a)).rotate(a * 180 / Math.PI);
    }
    doc.text(ch, -w / 2, -asc, { lineBreak: false });
    doc.restore();
  });
}

/** A QR code's dark modules only, spanning size × size from (x, y). */
function drawModules(doc, modules, x, y, size, color) {
  const n = modules.size;
  const cell = size / n;
  for (let row = 0; row < n; row++) {
    let col = 0;
    while (col < n) {
      if (!modules.get(row, col)) { col += 1; continue; }
      const start = col;
      while (col < n && modules.get(row, col)) col += 1;
      // A hair of overlap so no white seams show between modules when printed
      doc.rect(x + start * cell, y + row * cell, (col - start) * cell + 0.01, cell + 0.01);
    }
  }
  doc.fill(color);
}

// The QR finder patterns ("eyes"): 7 × 7 at three corners.
const eyeOrigins = (n) => [[0, 0], [0, n - 7], [n - 7, 0]];
const inEye = (n, r, c) => eyeOrigins(n).some(([er, ec]) => r >= er && r < er + 7 && c >= ec && c < ec + 7);

/** A plump heart `w` wide, centred on (cx, cy). */
function heartPath(doc, cx, cy, w) {
  const s = w / 2;
  doc.moveTo(cx, cy + s * 0.95)
    .bezierCurveTo(cx - s * 0.35, cy + s * 0.6, cx - s, cy + s * 0.25, cx - s, cy - s * 0.25)
    .bezierCurveTo(cx - s, cy - s * 0.75, cx - s * 0.45, cy - s * 0.95, cx, cy - s * 0.5)
    .bezierCurveTo(cx + s * 0.45, cy - s * 0.95, cx + s, cy - s * 0.75, cx + s, cy - s * 0.25)
    .bezierCurveTo(cx + s, cy + s * 0.25, cx + s * 0.35, cy + s * 0.6, cx, cy + s * 0.95)
    .closePath();
}

/** Cells (odd, so it centres on a module) cleared for the heart: about 9% of the code. */
const heartCells = (n) => Math.round(n * 0.27) | 1;

/**
 * The circle code for `url`, centred on (cx, cy): a ring of radius `ring`, the
 * code's corners on its inner edge, dots + round eyes + a heart, pale dots in
 * the gaps. Error correction H so the heart costs nothing. Returns the module count.
 */
function drawCircleCode(doc, cx, cy, url, { ring, ringWidth, ink, ringColor, halo, heart }) {
  const modules = QRCode.create(url, { errorCorrectionLevel: 'H' }).modules;
  const n = modules.size;
  const size = circleCodeSide(ring, ringWidth);
  const cell = size / n;
  const x0 = cx - size / 2;
  const y0 = cy - size / 2;
  const dotR = cell * 0.46;
  const inner = ring - ringWidth / 2;

  // Decorative dots on the code's own grid, a one-cell gap from it, inside the
  // ring. Fixed seed: the same label every time.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const k = Math.ceil(inner / cell) + 1;
  for (let r = -k; r < n + k; r++) {
    for (let c = -k; c < n + k; c++) {
      if (r >= -1 && r <= n && c >= -1 && c <= n) continue;
      const px = x0 + (c + 0.5) * cell;
      const py = y0 + (r + 0.5) * cell;
      if (Math.hypot(px - cx, py - cy) > inner - cell * 0.5) continue;
      if (rnd() < 0.45) doc.circle(px, py, dotR);
    }
  }
  doc.fill(halo);
  doc.circle(cx, cy, ring).lineWidth(ringWidth).strokeColor(ringColor).stroke();

  const hole = heartCells(n);
  const lo = (n - hole) / 2;
  const hi = (n + hole) / 2;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!modules.get(r, c) || inEye(n, r, c)) continue;
      if (r + 0.5 > lo && r + 0.5 < hi && c + 0.5 > lo && c + 0.5 < hi) continue;
      doc.circle(x0 + (c + 0.5) * cell, y0 + (r + 0.5) * cell, dotR);
    }
  }
  doc.fill(ink);
  for (const [er, ec] of eyeOrigins(n)) {
    const ex = x0 + (ec + 3.5) * cell;
    const ey = y0 + (er + 3.5) * cell;
    doc.circle(ex, ey, 3.5 * cell).fill(ink);
    doc.circle(ex, ey, 2.5 * cell).fill('#FFFFFF');
    doc.circle(ex, ey, 1.5 * cell).fill(ink);
  }
  heartPath(doc, cx, cy + cell * 0.3, (hole - 1) * cell);
  doc.fill(heart);
  return n;
}

/** What the bottom of a Totem label says for `name`: capitals, sized to fit. */
function totemNameLine(doc, name) {
  const L = TOTEM_LABEL;
  const words = String(name || '').replace(/\s+/g, ' ').trim().toUpperCase() || L.noName;
  return fitArcText(words, {
    measure: measureWith(doc, L.font), radius: L.bandOuter, maxAngle: L.nameMaxAngle,
    size: L.size, minSize: L.minSize, spacing: L.spacing
  });
}

/**
 * One Totem label centred on (cx, cy): white circle, "TAP OR SCAN"
 * round the top, the code for `url`, the store's name round the bottom.
 */
function drawTotemLabel(doc, cx, cy, url, name) {
  const L = TOTEM_LABEL;
  const r = L.diameter / 2;
  doc.save();
  doc.circle(cx, cy, r).fill('#FFFFFF');
  let n;
  if (qrStyle() === 'circle') {
    n = drawCircleCode(doc, cx, cy, url, { ring: L.ring, ringWidth: L.ringWidth, ink: L.ink, ringColor: L.words, halo: L.halo, heart: L.heart });
  } else {
    const modules = QRCode.create(url, { errorCorrectionLevel: 'M' }).modules;
    drawModules(doc, modules, cx - L.qr / 2, cy - L.qr / 2, L.qr, L.ink);
    n = modules.size;
  }
  const top = fitArcText(L.top, {
    measure: measureWith(doc, L.font), radius: L.bandInner, maxAngle: L.topMaxAngle,
    size: L.size, minSize: L.minSize, spacing: L.spacing
  });
  arcText(doc, top.text, cx, cy, L.bandInner, { font: L.font, size: top.size, color: L.words, spacing: L.spacing });
  const bottom = totemNameLine(doc, name);
  arcText(doc, bottom.text, cx, cy, L.bandOuter, { font: L.font, size: bottom.size, color: L.words, bottom: true, spacing: L.spacing });
  doc.restore();
  return { modules: n, name: bottom.text, nameSize: bottom.size, qr: qrStyle() === 'circle' ? L.circleQr : L.qr };
}

/**
 * One table sticker centred on (cx, cy), opening `url` (the store's window code).
 * `clear`: for transparent label stock (Wes, 2026-11-24: "so all you see is the
 * print, not the colored background"): no cream, only the words and the code.
 */
function drawTableSticker(doc, cx, cy, url, { clear = false } = {}) {
  const T = TABLE_STICKER;
  const r = T.diameter / 2;
  doc.save();
  if (!clear) doc.circle(cx, cy, r + T.bleed).fill(T.cream);
  let n;
  if (qrStyle() === 'circle') {
    n = drawCircleCode(doc, cx, cy, url, { ring: T.ring, ringWidth: T.ringWidth, ink: T.navy, ringColor: T.navy, halo: T.halo, heart: T.heart });
  } else {
    const modules = QRCode.create(url, { errorCorrectionLevel: 'M' }).modules;
    drawModules(doc, modules, cx - T.qr / 2, cy - T.qr / 2, T.qr, T.navy);
    n = modules.size;
  }
  arcText(doc, T.top, cx, cy, T.topRadius, { font: T.font, size: T.topSize, color: T.navy, spacing: T.topSpacing });
  arcText(doc, T.bottom, cx, cy, T.bottomRadius, { font: T.font, size: T.bottomSize, color: T.navy, bottom: true, spacing: T.bottomSpacing });
  doc.restore();
  return { modules: n, qr: qrStyle() === 'circle' ? T.circleQr : T.qr };
}

module.exports = { MM, TOTEM_LABEL, qrStyle, circleCodeSide, heartCells, drawCircleCode, TABLE_STICKER, drawTableSticker, arcLength, fitArcText, measureWith, arcText, drawModules, totemNameLine, drawTotemLabel };
