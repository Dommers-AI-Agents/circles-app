const PDFDocument = require('pdfkit');
const art = require('../sleeveLabelArt');

describe('sleeveLabelArt', () => {
  test('the sheet is Avery 5163: ten 4 × 2 in labels, 2 × 5, inside a Letter page', () => {
    const s = art.SLEEVE_SHEET;
    expect(art.SLEEVES_PER_SHEET).toBe(10);
    expect([s.width, s.height]).toEqual([288, 144]);
    expect(s.x).toEqual([11.25, 312.75]);
    expect(s.y).toEqual([36, 180, 324, 468, 612]);
    expect(art.sleevePosition(0)).toEqual({ x: 11.25, y: 36 });
    expect(art.sleevePosition(1)).toEqual({ x: 312.75, y: 36 });
    expect(art.sleevePosition(9)).toEqual({ x: 312.75, y: 612 });
    // The columns do not overlap and the last label stays on the page
    expect(s.x[0] + s.width).toBeLessThanOrEqual(s.x[1]);
    expect(s.x[1] + s.width).toBeLessThanOrEqual(612);
    expect(s.y[4] + s.height).toBeLessThanOrEqual(792);
  });

  test("a store's labels alternate the two sayings, and both name the store", () => {
    expect([0, 1, 2, 3].map(art.sleeveSide)).toEqual(['A', 'B', 'A', 'B']);
    const doc = new PDFDocument({ size: 'LETTER', margin: 0 });
    for (const side of ['A', 'B']) {
      const drawn = art.drawSleeveLabel(doc, 11.25, 36, 'https://api.favcircles.com/s/ABC123', 'Port Coffee', side);
      expect(drawn).toEqual({ modules: 29, name: 'Port Coffee', side });
    }
    expect(art.drawSleeveLabel(doc, 11.25, 36, 'https://api.favcircles.com/s/ABC123', '').side).toBe('A');
    doc.end();
  });
});
