const PDFDocument = require('pdfkit');
const art = require('../tentCardArt');

// Every character half as wide as the type is tall
const measure = (text, size) => [...text].length * size / 2;
const fit = (text) => art.fitLine(text, { measure, width: 100, size: 10, minSize: 8 });

describe('tentCardArt', () => {
  test('the sheet is Avery 5302: four 3½ × 4 in tents, 2 × 2, inside a Letter page', () => {
    const s = art.TENT_SHEET;
    expect(art.TENTS_PER_SHEET).toBe(4);
    expect([s.width, s.face]).toEqual([252, 144]);
    expect(s.x).toEqual([36, 324]);
    expect(s.y).toEqual([90, 414]);
    expect(art.tentPosition(0)).toEqual({ x: 36, y: 90 });
    expect(art.tentPosition(1)).toEqual({ x: 324, y: 90 });
    expect(art.tentPosition(2)).toEqual({ x: 36, y: 414 });
    expect(art.tentPosition(3)).toEqual({ x: 324, y: 414 });
    // The last tent and its bleed stay on the page; neighbours' bleeds do not touch
    expect(s.x[1] + s.width + s.bleed).toBeLessThanOrEqual(612);
    expect(s.y[1] + s.face * 2 + s.bleed).toBeLessThanOrEqual(792);
    expect(s.x[0] + s.width + s.bleed).toBeLessThanOrEqual(s.x[1] - s.bleed);
    expect(s.y[0] + s.face * 2 + s.bleed).toBeLessThanOrEqual(s.y[1] - s.bleed);
  });

  test('a name that fits keeps its size; a longer one shrinks; a very long one is cut short', () => {
    expect(fit('  Port   Coffee ')).toEqual({ text: 'Port Coffee', size: 10 });
    expect(fit('')).toEqual({ text: '', size: 10 });
    const shrunk = fit('X'.repeat(22)); // 110 wide at 10
    expect(shrunk.text).toBe('X'.repeat(22));
    expect(shrunk.size).toBeLessThan(10);
    expect(measure(shrunk.text, shrunk.size)).toBeLessThanOrEqual(100);
    const cut = fit('Groovers Listening Bar and Kitchen of Greater Charlotte');
    expect(cut.size).toBe(8);
    expect(cut.text.endsWith('…')).toBe(true);
    expect(measure(cut.text, cut.size)).toBeLessThanOrEqual(100);
  });

  test('a tent draws with the real fonts, and every line of the store name fits beside the code', () => {
    const doc = new PDFDocument({ size: 'LETTER', margin: 0 });
    const C = art.TENT_CARD;
    const room = art.TENT_SHEET.width - C.pad * 2 - C.tile - 12;
    const measure = (t, s) => doc.font(C.serif).fontSize(s).widthOfString(t);
    const fitName = (name) => art.fitName(name, { measure, width: room, size: C.nameSize, oneLineMin: C.oneLineMin, twoLineSize: C.twoLineSize, minSize: C.minNameSize });
    expect(fitName('Port Coffee')).toEqual({ lines: ['Port Coffee'], size: C.nameSize });
    expect(fitName('Caffeena Coffee House').lines).toEqual(['Caffeena Coffee House']);
    const two = fitName('Groovers Listening Bar and Kitchen');
    expect(two.lines).toEqual(['Groovers Listening', 'Bar and Kitchen']);
    const cut = fitName('Groovers Listening Bar and Kitchen of Greater Charlotte and the Wider Carolinas Region');
    expect(cut.lines.join(' ').endsWith('…') || cut.lines.length === 2).toBe(true);
    for (const fitted of [two, cut]) for (const line of fitted.lines) expect(measure(line, fitted.size)).toBeLessThanOrEqual(room);
    for (const name of ['Port Coffee', 'Groovers Listening Bar and Kitchen of Greater Charlotte', '']) {
      const drawn = art.drawTentCard(doc, 36, 90, 'https://api.favcircles.com/s/ABC123', name);
      expect(drawn.modules).toBe(29);
      expect(drawn.name).toBeTruthy();
    }
    doc.end();
  });

  test('both faces carry the store name; with no name, face A keeps the general hook', () => {
    const QRCode = require('qrcode');
    const modules = QRCode.create('https://api.favcircles.com/s/ABC123', { errorCorrectionLevel: 'M' }).modules;
    const doc = new PDFDocument({ size: 'LETTER', margin: 0 });
    expect(art.drawTentFace(doc, 'A', modules, 'Port Coffee')).toBe('Port Coffee');
    expect(art.drawTentFace(doc, 'B', modules, 'Port Coffee')).toBe('Port Coffee');
    expect(art.drawTentFace(doc, 'A', modules, '')).toBe('');
    expect(art.drawTentFace(doc, 'B', modules, '')).toBe(art.TENT_CARD.noName);
    doc.end();
  });
});
