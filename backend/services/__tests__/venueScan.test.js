// Store-owner scans (2026-10-20): menu photos → a full menu draft (Claude),
// hours sign and flyer → drafts (Clairic). Drafts only; nothing is saved by
// a scan. Model replies here are recorded shapes, not live calls.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));

const sharp = require('sharp');
const storefront = require('../venueStorefront');
const menuReader = require('../scan/menuReader');
const hoursReader = require('../scan/hoursReader');
const flyerReader = require('../scan/flyerReader');
const clairic = require('../scan/clairic');
const images = require('../scan/images');
const scanService = require('../scan');

const pngBase64 = async (w = 3000, h = 1500) =>
  (await sharp({ create: { width: w, height: h, channels: 3, background: '#ffffff' } }).png().toBuffer()).toString('base64');

describe('the full menu', () => {
  test('keeps sections and items, drops empty ones, applies the caps', () => {
    const { value, errors } = storefront.normalizeMenu({
      source: 'scan',
      sections: [
        { name: 'Starters', items: [{ name: 'Garlic knots', price: '$6', description: 'With marinara', tags: ['vegetarian'] }, { name: '  ' }] },
        { name: 'Empty', items: [] },
        { name: '', items: [{ name: 'Water' }] }
      ]
    });
    expect(errors).toEqual([]);
    expect(value.source).toBe('scan');
    expect(value.sections.map((s) => s.name)).toEqual(['Starters', 'Menu']);
    expect(value.sections[0].items).toHaveLength(1);
    expect(value.sections[0].items[0]).toMatchObject({ name: 'Garlic knots', price: '$6', description: 'With marinara', tags: ['vegetarian'] });
    expect(value.sections[0].items[0].id).toBeTruthy();
  });

  test('too many items or sections is an error the editor can show', () => {
    const many = Array.from({ length: 401 }, (_, i) => ({ name: `Item ${i}` }));
    expect(storefront.normalizeMenu({ sections: [{ name: 'All', items: many }] }).errors.join()).toMatch(/400 items/);
    const sections = Array.from({ length: 31 }, (_, i) => ({ name: `S${i}`, items: [{ name: 'x' }] }));
    expect(storefront.normalizeMenu({ sections }).errors.join()).toMatch(/30 sections/);
  });

  test('customers see the menu only while the venue is on Business', () => {
    const venue = { category: 'restaurant', storefront: { menu: { sections: [{ id: 's', name: 'Pizza', items: [{ id: 'i', name: 'Margherita', price: '14' }] }] } } };
    expect(storefront.publicStorefront(venue, { live: true }).menu.sections[0].items[0].name).toBe('Margherita');
    expect(storefront.publicStorefront(venue, { live: false })).toBeNull();
    expect(storefront.ownerStorefront({ category: 'cafe' }).menu.sections).toEqual([]);
  });
});

describe('menu reader', () => {
  test('the model’s menu becomes a clean draft with unsure items kept and flagged', () => {
    const draft = menuReader.toDraft({
      sections: [
        { name: 'Pizza', items: [
          { name: 'Margherita', price: '14', description: 'Tomato, mozzarella, basil', tags: ['vegetarian'] },
          { name: 'Pepper  oni', price: '$16.50', unsure: true },
          { name: '' }
        ] },
        { name: 'Drinks', items: [] }
      ],
      notes: 'Page 2 was cut off at the bottom.'
    });
    expect(draft.itemCount).toBe(2);
    expect(draft.sections).toHaveLength(1);
    expect(draft.sections[0].items[1]).toMatchObject({ name: 'Pepper oni', price: '$16.50', unsure: true });
    expect(draft.notes).toMatch(/cut off/);
  });

  test('one price printed for a whole section is each item’s price (Giddy Goat: empanadas came back with none)', () => {
    const draft = menuReader.toDraft({
      sections: [
        { name: 'Empanadas', price: '$4.50 each', note: '3 for $12, 6 for $22', items: [
          { name: 'Chicken', description: 'Diced chicken, peppers, onions, egg' },
          { name: 'Caprese' },
          { name: 'Party box', price: '$40', description: 'A dozen' }
        ] },
        { name: 'Coffee', items: [{ name: 'Latte', price: '$5.50' }, { name: 'Water' }] }
      ]
    });
    const [chicken, caprese, box] = draft.sections[0].items;
    expect(chicken).toMatchObject({ price: '$4.50 each', description: 'Diced chicken, peppers, onions, egg · 3 for $12, 6 for $22' });
    expect(caprese).toMatchObject({ price: '$4.50 each', description: '3 for $12, 6 for $22' });
    expect(box).toMatchObject({ price: '$40', description: 'A dozen' });
    expect(draft.sections[1].items[1]).toMatchObject({ name: 'Water', price: null, description: null });
    expect(menuReader.TOOL.input_schema.properties.sections.items.properties).toHaveProperty('price');
  });

  test('not a menu: no sections, the note explains', () => {
    const draft = menuReader.toDraft({ sections: [], notes: 'This is a photo of a dog.' });
    expect(draft.sections).toEqual([]);
    expect(draft.notes).toMatch(/dog/);
  });
});

describe('hours reader', () => {
  const ans = (value, confidence = 0.95) => ({ type: 'text', value, confidence, p_null: value === null ? 0.9 : 0.02 });
  const H = (open, close, unsure = false) => ({ open, close, isClosed: false, unsure });

  test('the sign is asked for as printed text, one field a day (the model gets AM/PM wrong when asked for times)', () => {
    const fields = hoursReader.fields();
    expect(Object.keys(fields)).toEqual(hoursReader.DAYS.map((d) => `${d}_hours`));
    expect(Object.values(fields).every((f) => f.type === 'text')).toBe(true);
  });

  test('Giddy Goat’s sign: 1:00 PM is one in the afternoon', () => {
    const answers = {
      sun_hours: ans('8:00 AM - 1:00 PM', 0.99), mon_hours: ans('6:30 AM - 7:00 PM', 1), tue_hours: ans('6:30 AM - 7:00 PM', 1),
      wed_hours: ans('6:30 AM - 7:00 PM', 1), thu_hours: ans('6:30 AM - 7:00 PM', 0.99), fri_hours: ans('6:30 AM - 1:00 PM', 0.97),
      sat_hours: ans('8:00 AM - 1:00 PM', 0.99)
    };
    const { hours, found } = hoursReader.toDraft(answers);
    expect(found).toBe(7);
    expect(hours[0]).toEqual({ day: 0, ...H('08:00', '13:00') });
    expect(hours[1]).toEqual({ day: 1, ...H('06:30', '19:00') });
    expect(hours[5]).toEqual({ day: 5, ...H('06:30', '13:00') });
    expect(hours[6]).toEqual({ day: 6, ...H('08:00', '13:00') });
  });

  test.each([
    ['6:30 AM - 1:00 PM', H('06:30', '13:00')],
    ['11am to 9pm', H('11:00', '21:00')],
    ['7 a.m. – 3 p.m.', H('07:00', '15:00')],
    ['10:00AM-12:00AM', H('10:00', '00:00')],
    ['12:00 PM - 12:30 PM', H('12:00', '12:30')],
    ['Noon - Midnight', H('12:00', '00:00')],
    ['5 PM - 2 AM', H('17:00', '02:00')],
    ['1 - 5 PM', H('13:00', '17:00')],
    ['7 - 3 PM', H('07:00', '15:00', true)],
    ['11 - 2 AM', H('23:00', '02:00', true)],
    ['07:00 - 15:00', H('07:00', '15:00')],
    ['9.30 - 17.00', H('09:30', '17:00')],
    ['9 - 5', H('09:00', '17:00', true)],
    ['7:30 - 12', H('07:30', '12:00', true)],
    ['11 AM - 2 PM, 5 PM - 9 PM', H('11:00', '21:00', true)],
    ['Open 24 hours', H('00:00', '23:59')],
    ['CLOSED', { open: null, close: null, isClosed: true, unsure: false }],
    ['Closed Sundays', { open: null, close: null, isClosed: true, unsure: false }]
  ])('"%s"', (printed, expected) => {
    expect(hoursReader.parseHours(printed)).toEqual(expected);
  });

  test.each([[''], [null], ['By appointment'], ['15:00 PM'], ['Open at 7'], ['25:00 - 26:00']])('nothing to read in %j', (printed) => {
    expect(hoursReader.parseHours(printed)).toBeNull();
  });

  test('a closed day, a day the sign doesn’t mention, a shaky read, and a guess left blank', () => {
    const answers = {};
    for (const d of hoursReader.DAYS) answers[`${d}_hours`] = ans('7:00 AM - 3:00 PM');
    answers.sun_hours = ans('Closed', 0.9);
    answers.wed_hours = ans(null);
    answers.sat_hours = ans('8:00 AM - 3:00 PM', 0.5);
    answers.fri_hours = ans('7:00 AM - 11:00 AM', 0.14);
    const { hours, found } = hoursReader.toDraft(answers);
    expect(hours[0]).toEqual({ day: 0, open: null, close: null, isClosed: true, unsure: false });
    expect(hours[1]).toEqual({ day: 1, ...H('07:00', '15:00') });
    expect(hours[3]).toEqual({ day: 3, open: null, close: null, isClosed: false, unsure: false });
    expect(hours[6]).toEqual({ day: 6, ...H('08:00', '15:00', true) });
    expect(hours[5]).toEqual({ day: 5, open: null, close: null, isClosed: false, unsure: false });
    expect(found).toBe(5);
  });
});

describe('flyer reader', () => {
  test('an event: title, message, date and times', () => {
    const d = flyerReader.toDraft({
      title: { value: 'Trivia Night', confidence: 0.95 },
      details: { value: 'Teams of up to 6. Prizes for the top 3!', confidence: 0.9 },
      event_date: { value: '2026-10-30', confidence: 0.6 },
      start_time: { value: '19:00:00', confidence: 0.9 },
      end_time: { value: null },
      is_free: { value: 'Free entry', confidence: 0.9 },
      ends_on: { value: null }
    });
    expect(d).toMatchObject({ title: 'Trivia Night', event: { localDate: '2026-10-30', localTime: '19:00', endTime: null, isFree: true }, expiresOn: null });
    expect(d.unsure).toEqual(['event_date']);
  });

  test('a special that runs until a date, long text clipped to the form’s limits', () => {
    const d = flyerReader.toDraft({
      title: { value: 'Happy hour '.repeat(12), confidence: 0.9 },
      details: { value: 'Half price apps 3–6pm weekdays', confidence: 0.9 },
      event_date: { value: null }, start_time: { value: null }, end_time: { value: null }, is_free: { value: null },
      ends_on: { value: '2026-11-30', confidence: 0.9 }
    });
    expect(d.title.length).toBeLessThanOrEqual(80);
    expect(d.event).toBeNull();
    expect(d.expiresOn).toBe('2026-11-30');
  });

  test('Claude\u2019s wording replaces Clairic\u2019s mangled text; the dates and times stay Clairic\u2019s', () => {
    const clairicDraft = flyerReader.toDraft({
      title: { value: 'HAPP HOUR', confidence: 0.56 }, details: { value: 'Half-price lattes & &ries', confidence: 0.61 },
      event_date: { value: '2026-10-23', confidence: 0.99 }, start_time: { value: '15:00:00', confidence: 0.99 },
      end_time: { value: '18:00:00', confidence: 0.99 }, is_free: { value: null }, ends_on: { value: null }
    });
    expect(clairicDraft.unsure).toEqual(['title', 'details']);
    const d = flyerReader.mergeWording(clairicDraft, { title: 'HAPPY HOUR', details: 'Half-price lattes & pastries every Friday' });
    expect(d).toMatchObject({ title: 'HAPPY HOUR', message: 'Half-price lattes & pastries every Friday', event: { localDate: '2026-10-23', localTime: '15:00', endTime: '18:00' }, unsure: [] });
    // Claude unavailable: Clairic's draft as it was, flags kept
    expect(flyerReader.mergeWording(clairicDraft, null)).toBe(clairicDraft);
    // Clairic unavailable: the wording alone, no event
    expect(flyerReader.mergeWording(null, { title: 'Trivia', details: 'Tuesdays' })).toMatchObject({ title: 'Trivia', message: 'Tuesdays', event: null, unsure: [] });
  });
});

describe('images', () => {
  test('downscaled to 2,000 px on the long edge as JPEG', async () => {
    const [img] = await images.prepare([await pngBase64()]);
    const meta = await sharp(Buffer.from(img.base64, 'base64')).metadata();
    expect(img.mediaType).toBe('image/jpeg');
    expect(Math.max(meta.width, meta.height)).toBe(2000);
  });

  test('refuses no photos, too many, or something that isn’t an image', async () => {
    await expect(images.prepare([])).rejects.toMatchObject({ code: 'no_images' });
    const one = await pngBase64(10, 10);
    await expect(images.prepare([one, one, one, one, one])).rejects.toMatchObject({ code: 'too_many_images' });
    await expect(images.prepare([Buffer.from('not an image').toString('base64')])).rejects.toMatchObject({ code: 'bad_image' });
  });
});

describe('menu PDFs (2026-11-01)', () => {
  // A minimal PDF with `pages` page objects
  const pdfBase64 = (pages = 1) => Buffer.from(
    `%PDF-1.4\n1 0 obj << /Type /Pages /Count ${pages} >> endobj\n`
    + Array.from({ length: pages }, (_, i) => `${i + 2} 0 obj << /Type /Page /Parent 1 0 R >> endobj\n`).join('')
    + '%%EOF', 'latin1').toString('base64');

  test('a PDF is checked and counted, not rasterized', () => {
    const pdf = images.preparePdf(pdfBase64(3));
    expect(pdf).toMatchObject({ mediaType: 'application/pdf', pages: 3 });
    expect(images.pdfPageCount(Buffer.from('/Type /Pages /Type /Page /Type/Page'))).toBe(2);
  });

  test('not a PDF, or too many pages, is refused', () => {
    expect(() => images.preparePdf(Buffer.from('hello').toString('base64'))).toThrow(expect.objectContaining({ code: 'bad_pdf' }));
    expect(() => images.preparePdf(pdfBase64(images.MAX_PDF_PAGES + 1))).toThrow(expect.objectContaining({ code: 'pdf_too_long' }));
  });

  test('the menu reader sends the PDF as a document', async () => {
    const key = process.env.ANTHROPIC_API_KEY; process.env.ANTHROPIC_API_KEY = 'test';
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ content: [{ type: 'tool_use', input: { sections: [{ name: 'Coffee', items: [{ name: 'Latte', price: '$5' }] }] } }], usage: { input_tokens: 3000, output_tokens: 200 } })
    });
    const { draft } = await menuReader.read([images.preparePdf(pdfBase64(2))]);
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body.messages[0].content[0]).toMatchObject({ type: 'document', source: { type: 'base64', media_type: 'application/pdf' } });
    expect(body.messages[0].content[1].text).toMatch(/PDF/);
    expect(draft.sections[0].items[0]).toMatchObject({ name: 'Latte', price: '$5' });
    fetchSpy.mockRestore();
    if (key) process.env.ANTHROPIC_API_KEY = key; else delete process.env.ANTHROPIC_API_KEY;
  });

  test('a PDF is for menus only', async () => {
    await expect(scanService.scan({ kind: 'hours', pdf: pdfBase64(1), venue: { venueId: 'v1' }, userId: 'u', db: mockDb }))
      .rejects.toMatchObject({ code: 'pdf_menu_only' });
  });
});

describe('the scan service', () => {
  const venue = { venueId: 'v1', timeZone: 'America/New_York' };
  beforeEach(() => { mockDb.rows('dailyBudgets').clear(); mockDb.rows('scanUsage').clear(); });

  test('an unknown kind is refused before any model is called', async () => {
    await expect(scanService.scan({ kind: 'receipt', images: [], venue, userId: 'u', db: mockDb })).rejects.toMatchObject({ code: 'bad_kind' });
  });

  test('without Cloudflare set up, hours and flyer scans say so (the editor still works by hand)', async () => {
    const saved = { a: process.env.CLOUDFLARE_ACCOUNT_ID, t: process.env.CLOUDFLARE_AI_TOKEN };
    delete process.env.CLOUDFLARE_ACCOUNT_ID; delete process.env.CLOUDFLARE_AI_TOKEN;
    await expect(scanService.scan({ kind: 'hours', images: [await pngBase64(50, 50)], venue, userId: 'u', db: mockDb }))
      .rejects.toMatchObject({ status: 503, code: 'scan_unavailable' });
    // A flyer with neither Cloudflare nor Claude set up says so too
    const key = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
    await expect(scanService.scan({ kind: 'flyer', images: [await pngBase64(50, 50)], venue, userId: 'u', db: mockDb }))
      .rejects.toMatchObject({ status: 503, code: 'scan_unavailable' });
    if (key) process.env.ANTHROPIC_API_KEY = key;
    Object.assign(process.env, saved.a ? { CLOUDFLARE_ACCOUNT_ID: saved.a } : {}, saved.t ? { CLOUDFLARE_AI_TOKEN: saved.t } : {});
  });

  test('20 scans a day per venue, then a clear refusal', async () => {
    const spy = jest.spyOn(hoursReader, 'read').mockResolvedValue({ draft: { hours: [], found: 0 }, usage: { engine: 'clairic', inputTokens: 900 } });
    const img = await pngBase64(50, 50);
    for (let i = 0; i < 20; i += 1) await scanService.scan({ kind: 'hours', images: [img], venue, userId: 'u', db: mockDb });
    await expect(scanService.scan({ kind: 'hours', images: [img], venue, userId: 'u', db: mockDb })).rejects.toMatchObject({ status: 429, code: 'scan_limit' });
    await new Promise((r) => setImmediate(r));
    expect([...mockDb.rows('scanUsage').values()][0]).toMatchObject({ venueId: 'v1', kind: 'hours', engine: 'clairic', inputTokens: 900 });
    spy.mockRestore();
  });

  test('25 scans a day per PERSON across all their stores, so more stores can\u2019t multiply it', async () => {
    const spy = jest.spyOn(hoursReader, 'read').mockResolvedValue({ draft: { hours: [], found: 0 }, usage: { engine: 'clairic', inputTokens: 1 } });
    const img = await pngBase64(50, 50);
    for (let i = 0; i < 25; i += 1) {
      await scanService.scan({ kind: 'hours', images: [img], venue: { venueId: `store${i % 3}` }, userId: 'owner', db: mockDb });
    }
    await expect(scanService.scan({ kind: 'hours', images: [img], venue: { venueId: 'store9' }, userId: 'owner', db: mockDb }))
      .rejects.toMatchObject({ status: 429, code: 'scan_limit' });
    // Someone else is unaffected
    await expect(scanService.scan({ kind: 'hours', images: [img], venue: { venueId: 'store9' }, userId: 'manager', db: mockDb })).resolves.toMatchObject({ kind: 'hours' });
    spy.mockRestore();
  });

  test('a menu from the store\u2019s website: the page text reaches the reader; a page with no menu spends nothing', async () => {
    const menuReader = require('../scan/menuReader');
    const spy = jest.spyOn(menuReader, 'read').mockResolvedValue({ draft: { sections: [{ id: 's', name: 'Sandwiches', items: [{ id: 'i', name: 'Chicken Torta', price: '13.49' }] }], notes: null, itemCount: 1 }, usage: { engine: 'claude', inputTokens: 9000 } });
    const fromUrl = async (url) => ({ sources: [], text: `Chicken Torta $13.49 (${url})`, sourceUrl: 'https://rhinomarket.com/menu/', pdfUrl: null });
    const got = await scanService.scan({ kind: 'menu', url: 'rhinomarket.com/menu', venue, userId: 'u', db: mockDb, fromUrl });
    expect(got.draft.itemCount).toBe(1);
    expect(got.source).toEqual({ url: 'https://rhinomarket.com/menu/', pdfUrl: null });
    expect(spy.mock.calls[0][1]).toMatchObject({ text: 'Chicken Torta $13.49 (rhinomarket.com/menu)', sourceUrl: 'https://rhinomarket.com/menu/' });
    // Hours and flyers don't take an address
    await expect(scanService.scan({ kind: 'hours', url: 'x.com', venue, userId: 'u', db: mockDb, fromUrl })).rejects.toMatchObject({ code: 'pdf_menu_only' });
    // A page with no menu on it is refused before any allowance is spent
    mockDb.rows('dailyBudgets').clear();
    const noMenu = async () => { const { ServiceError } = require('../../utils/serviceError'); throw new ServiceError(422, 'menu_not_found', 'none'); };
    await expect(scanService.scan({ kind: 'menu', url: 'x.com', venue, userId: 'u', db: mockDb, fromUrl: noMenu })).rejects.toMatchObject({ code: 'menu_not_found' });
    expect(mockDb.rows('dailyBudgets').size).toBe(0);
    spy.mockRestore();
  });

  test('clairic.read keeps a confident value, flags an unsure one, leaves a missing one empty', () => {
    expect(clairic.read({ value: '07:00', confidence: 0.9 })).toEqual({ value: '07:00', unsure: false });
    expect(clairic.read({ value: '07:00', confidence: 0.4 })).toEqual({ value: '07:00', unsure: true });
    expect(clairic.read({ value: null, p_null: 0.9 })).toEqual({ value: null, unsure: false });
  });
});
