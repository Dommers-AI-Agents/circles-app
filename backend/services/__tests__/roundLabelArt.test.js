const PDFDocument = require('pdfkit');
const art = require('../roundLabelArt');

// Every glyph half as wide as the type is tall, so the arithmetic is easy to read
const measure = (text, size) => [...text].map(() => size / 2);
const fit = (text, extra = {}) => art.fitArcText(text, { measure, radius: 100, maxAngle: 45, size: 10, minSize: 5, spacing: 0, ...extra });
const room = 2 * 100 * 45 * Math.PI / 180; // 157.08

describe('roundLabelArt', () => {
  test('a name that fits keeps its size', () => {
    expect(fit('PORT COFFEE')).toEqual({ text: 'PORT COFFEE', size: 10 });
    expect(fit('  Port   Coffee ')).toEqual({ text: 'Port Coffee', size: 10 });
    expect(fit('')).toEqual({ text: '', size: 10 });
    expect(fit(null).text).toBe('');
  });

  test('a longer name shrinks until it fits, never below the smallest size', () => {
    const name = 'X'.repeat(40); // 200 wide at size 10
    const got = fit(name);
    expect(got.text).toBe(name);
    expect(got.size).toBeLessThan(10);
    expect(got.size).toBeGreaterThanOrEqual(5);
    expect(art.arcLength(measure(got.text, got.size), 0)).toBeLessThanOrEqual(room);
  });

  test('the gaps between letters count, and do not shrink with the type', () => {
    const name = 'X'.repeat(30); // 150 of glyphs at size 10, plus 29 gaps of 1
    const got = fit(name, { spacing: 1 });
    expect(got.size).toBeLessThan(10);
    expect(art.arcLength(measure(got.text, got.size), 1)).toBeLessThanOrEqual(room);
  });

  test('a name too long for the smallest size is cut short, on a whole word when it can be', () => {
    const got = fit('GROOVERS LISTENING BAR AND KITCHEN OF GREATER CHARLOTTE NORTH CAROLINA');
    expect(got.size).toBe(5);
    expect(got.text.endsWith('…')).toBe(true);
    expect(art.arcLength(measure(got.text, 5), 0)).toBeLessThanOrEqual(room);
    const kept = got.text.slice(0, -1);
    expect('GROOVERS LISTENING BAR AND KITCHEN OF GREATER CHARLOTTE NORTH CAROLINA'.startsWith(kept + ' ')).toBe(true);
    // One endless word is simply cut
    const one = fit('X'.repeat(200));
    expect(one.text).toMatch(/^X+…$/);
    expect(art.arcLength(measure(one.text, 5), 0)).toBeLessThanOrEqual(room);
  });

  test('the Totem label keeps its words clear of the code and in from the cut edge', () => {
    const L = art.TOTEM_LABEL;
    const corner = L.qr / Math.SQRT2;
    const module33 = L.qr / 33; // a store link is a 33 × 33 code
    expect(L.bandInner - corner).toBeGreaterThanOrEqual(2 * module33); // square code: two quiet modules at the corners
    // circle code: corners on the ring's inner edge, the ring well inside "TAP OR SCAN"
    expect(L.circleQr / Math.SQRT2).toBeCloseTo(L.ring - L.ringWidth / 2, 6);
    expect(L.bandInner - (L.ring + L.ringWidth / 2)).toBeGreaterThanOrEqual(1.2 * art.MM);
    expect(L.diameter / 2 - L.bandOuter).toBeGreaterThanOrEqual(1.5 * art.MM); // type stays 1.5 mm in from the cut
    // Top and bottom words cannot run into each other
    expect(L.topMaxAngle + L.nameMaxAngle).toBeLessThan(180 - 20);
  });

  test('the Totem label says the store name in capitals, or FAVCIRCLES for no store', () => {
    const doc = new PDFDocument({ size: [108, 108], margin: 0 });
    const draw = (name) => art.drawTotemLabel(doc, 54, 54, 'https://api.favcircles.com/s/WIN123?t=totem', name);
    const port = draw('Port Coffee');
    expect(port).toMatchObject({ name: 'PORT COFFEE', nameSize: art.TOTEM_LABEL.size, qr: art.TOTEM_LABEL.circleQr });
    // error correction H: a bigger grid, its dots still big enough to print
    expect(port.qr / port.modules).toBeGreaterThanOrEqual(0.45 * art.MM);
    expect(draw('').name).toBe('FAVCIRCLES');
    expect(draw(undefined).name).toBe('FAVCIRCLES');
    const long = draw('Groovers Listening Bar');
    expect(long.name).toBe('GROOVERS LISTENING BAR');
    expect(long.nameSize).toBeLessThan(art.TOTEM_LABEL.size);
    expect(draw('Tommy\'s Tavern + Tap Morristown New Jersey').name).toBe('TOMMY\'S TAVERN + TAP…');
    doc.end();
  });

  test('the table sticker has no ring at the edge and keeps its words clear of the code and the cut edge', () => {
    const T = art.TABLE_STICKER;
    const doc = new PDFDocument({ size: [120, 120], margin: 0 });
    const drawn = art.drawTableSticker(doc, 60, 60, 'https://api.favcircles.com/s/WIN12345');
    expect(drawn.qr / drawn.modules).toBeGreaterThanOrEqual(0.45 * art.MM);
    doc.font(T.font).fontSize(T.bottomSize);
    const up = doc._font.ascender / 1000 * T.bottomSize;
    const down = -doc._font.descender / 1000 * T.bottomSize;
    expect(T.ring).toBeLessThan(T.diameter / 2 - 4 * art.MM); // the circle code's ring is inside the words, never at the cut (Wes, 2026-11-24)
    const edge = T.diameter / 2 - 1 * art.MM; // words stay 1 mm in from the cut
    // bottom words: tops two code dots clear of the code's corners, tails in from the cut
    expect(T.bottomRadius - up - T.qr / Math.SQRT2).toBeGreaterThanOrEqual(2 * T.qr / 29);
    // circle code: the ring stays under the bottom words' tops and the top word's baseline
    expect(T.bottomRadius - up - (T.ring + T.ringWidth / 2)).toBeGreaterThanOrEqual(0.3 * art.MM);
    expect(T.topRadius - (T.ring + T.ringWidth / 2)).toBeGreaterThanOrEqual(0.5 * art.MM);
    expect(T.bottomRadius + down).toBeLessThanOrEqual(edge);
    // top word: its capital stands outward from the baseline, well in from the cut
    const capHeight = doc._font.font.capHeight / doc._font.font.unitsPerEm * T.topSize;
    expect(capHeight).toBeGreaterThan(0.5 * T.topSize);
    expect(T.topRadius + capHeight).toBeLessThanOrEqual(edge);
    expect(T.topRadius).toBeGreaterThan(T.qr / 2 + 2 * art.MM);
    expect([T.top, T.bottom]).toEqual(['Psst…', 'regulars scan this']);
    doc.end();
  });

  test('on clear stock the table sticker is only its print: no cream circle', () => {
    const PDFDocument = require('pdfkit');
    const creamFills = (options) => {
      const doc = new PDFDocument({ size: [200, 200], margin: 0 });
      const fill = jest.spyOn(doc, 'fill');
      art.drawTableSticker(doc, 100, 100, 'https://api.favcircles.com/s/K7QM2XP', options);
      doc.end();
      return fill.mock.calls.filter(([c]) => c === art.TABLE_STICKER.cream).length;
    };
    expect(creamFills()).toBe(1);
    expect(creamFills({ clear: true })).toBe(0);
  });

  test('the Totem label\'s words are not the code\'s colour', () => {
    const L = art.TOTEM_LABEL;
    expect(L.words).not.toBe(L.ink);
  });

  test('ROUND_LABEL_QR_STYLE=square switches back to the plain square code', () => {
    const doc = new PDFDocument({ size: [108, 108], margin: 0 });
    const url = 'https://api.favcircles.com/s/WIN123?t=totem';
    process.env.ROUND_LABEL_QR_STYLE = 'square';
    try {
      expect(art.qrStyle()).toBe('square');
      expect(art.drawTotemLabel(doc, 54, 54, url, 'Port')).toMatchObject({ modules: 33, qr: art.TOTEM_LABEL.qr });
    } finally {
      delete process.env.ROUND_LABEL_QR_STYLE;
    }
    expect(art.qrStyle()).toBe('circle');
    doc.end();
  });

  test('the heart covers well under the 30% error correction H can repair', () => {
    for (const n of [29, 33, 37, 41]) expect((art.heartCells(n) ** 2) / (n * n)).toBeLessThan(0.12);
  });
});
