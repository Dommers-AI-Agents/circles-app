// A store's own website design (Wes, 2026-12-04): the owner's assistant
// writes the page; what it may contain is an allow-list, cleaned with real
// parsers. The page is served to customers under favcircles.com, so these
// tests are mostly about what must never get through.
const { FakeFirestore, FakeFieldValue: MockFieldValue } = require('../../__fixtures__/fakeFirestore');

const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb, FieldValue: MockFieldValue, admin: { firestore: { FieldValue: MockFieldValue } } }));
const mockLive = { value: true };
const mockNeverStarted = { value: false };
jest.mock('../ownerSubscriptionService', () => ({
  isVenueBusinessLive: async () => mockLive.value,
  venueLoyaltyStatus: async () => ({ active: mockLive.value, reason: mockLive.value ? 'owner_premium' : 'lapsed' }),
  loyaltyNeverStarted: async () => mockNeverStarted.value
}));
jest.mock('../../config/secrets', () => ({ jwtSecret: () => 'test-secret-test-secret-test-secret' }));
jest.mock('../emailService', () => ({ sendEmail: async () => ({}) }));
jest.mock('../notifyQuiet', () => ({ sendInBackground: () => {} }));
jest.mock('../venueHelpers', () => {
  const actual = jest.requireActual('../venueHelpers');
  return { ...actual, venueGlobalPlaceId: async (v) => v.globalPlaceId || null, venueManagerIds: (v) => v.managerUserIds || [] };
});

const rules = require('../storeSiteDesign');
const designs = require('../storeSiteDesignService');
const pages = require('../../views/orderPage');
const { isPublicAddress, resolvePublic, fetchPublicImage } = require('../../utils/safeImageFetch');

const OURS = 'https://firebasestorage.googleapis.com/v0/b/circles-app-83b67.firebasestorage.app/o/photo.jpg?alt=media';
const VENUE = { venueId: 'v1', venueName: "Sal's Bakery", active: true, ownerUserId: 'owner', slug: 'sals-bakery', globalPlaceId: 'gp1' };

beforeEach(async () => {
  process.env.STORE_SITE_DESIGN = '1';
  mockLive.value = true;
  mockNeverStarted.value = false;
  mockDb.reset && mockDb.reset();
  await mockDb.collection('stickerVenues').doc('v1').set(VENUE);
  await mockDb.collection('venueSlugs').doc('sals-bakery').set({ venueId: 'v1', slug: 'sals-bakery' });
});

describe('cleaning the HTML', () => {
  const clean = (html) => rules.cleanHtml(html);

  test('ordinary page markup stays as written', () => {
    const r = clean('<section class="hero" id="top"><h1>Fresh bread</h1><p>Every <strong>morning</strong></p><a href="#menu-list">Menu</a></section>');
    expect(r.html).toBe('<section class="hero" id="top"><h1>Fresh bread</h1><p>Every <strong>morning</strong></p><a href="#menu-list" rel="noopener">Menu</a></section>');
    expect(r.removed).toEqual([]);
  });

  test('scripts, frames, forms and event handlers never survive', () => {
    const r = clean('<div onclick="steal()"><script>alert(1)</script><iframe src="https://x.example"></iframe><form action="https://x.example"><input name="card"><button>Pay</button></form><object data="x"></object><svg onload="x()"><script>1</script></svg><a href="javascript:alert(1)">x</a><img src="x" onerror="alert(1)"></div>');
    expect(r.html).not.toMatch(/<script|<iframe|<form|<input|<button|<object|<svg|onclick|onerror|onload|javascript:/i);
    expect(r.html).not.toContain('alert(1)');
    expect(r.removed.join(' ')).toMatch(/<script>/);
    expect(r.removed.join(' ')).toMatch(/<form>/);
    expect(r.removed.join(' ')).toMatch(/onclick/);
  });

  test('a whole document is reduced to its body, with its <style> moved to the CSS', () => {
    const r = clean('<!doctype html><html><head><title>Sal</title><style>.a{color:red}</style></head><body><p class="a">Hi</p></body></html>');
    expect(r.html).toBe('<p class="a">Hi</p>');
    expect(r.styles).toEqual(['.a{color:red}']);
    expect(r.removed).toEqual([]);
  });

  test('pictures must be on our own hosts', () => {
    const r = clean(`<img src="https://evil.example/pixel.gif"><img src="http://firebasestorage.googleapis.com/a.jpg"><img src="${OURS}" alt="Bread"><img src="https://favcircles.com.evil.example/a.png"><img src="data:image/png;base64,AAAA">`);
    expect(r.html).toBe(`<img src="${OURS.replace(/&/g, '&amp;')}" alt="Bread" loading="lazy" />`);
    expect(r.removed.length).toBe(4);
  });

  test('the storage host alone is not ours: only our own bucket counts', () => {
    expect(rules.imageUrlAllowed(OURS)).toBe(true);
    expect(rules.imageUrlAllowed('https://favcircles.com/ig/posts/a.jpg')).toBe(true);
    for (const bad of [
      'https://firebasestorage.googleapis.com/v0/b/someone-elses-bucket/o/track.gif?alt=media',
      'https://firebasestorage.googleapis.com/v0/b/circles-app-83b67.firebasestorage.app/o/../../../b/evil/o/x.gif',
      'https://firebasestorage.googleapis.com/v0/b/circles-app-83b67.firebasestorage.app.evil/o/x.gif',
      'https://storage.googleapis.com/someone-elses-bucket/x.gif',
      'https://firebasestorage.googleapis.com\\.evil.example/v0/b/circles-app-83b67.firebasestorage.app/o/x.gif',
      'https://firebasestorage.googleapis.com:8443/v0/b/circles-app-83b67.firebasestorage.app/o/x.gif',
      'https://evil.example/v0/b/circles-app-83b67.firebasestorage.app/o/x.gif'
    ]) expect(rules.imageUrlAllowed(bad)).toBe(false);
  });

  test('links open safely and only to web, mail and phone addresses', () => {
    const r = clean('<a href="https://sals.example" target="_top">Site</a><a href="tel:+17045551212">Call</a><a href="data:text/html,x">bad</a>');
    expect(r.html).toBe('<a href="https://sals.example" target="_blank" rel="noopener">Site</a><a href="tel:+17045551212" rel="noopener">Call</a><a rel="noopener">bad</a>');
  });

  test('blocks: known names once each, self-closed tags mended', () => {
    const r = clean('<fc-block name="menu"/><p>After</p><fc-block name="Hours"></fc-block><fc-block name="menu"></fc-block><fc-block name="payments"></fc-block>');
    expect(r.blocks).toEqual(['menu', 'hours']);
    expect(r.html).toBe('<fc-block name="menu"></fc-block><p>After</p><fc-block name="hours"></fc-block>');
    expect(r.removed.join(' ')).toMatch(/second <fc-block name="menu">/i);
    expect(r.removed.join(' ')).toMatch(/payments/);
  });

  test('an id the ordering script looks up is taken off the owner’s element', () => {
    const r = clean('<div id="checkout">x</div><div id="placeBtn">y</div><div id="my-section">z</div>');
    expect(r.html).toBe('<div>x</div><div>y</div><div id="my-section">z</div>');
  });

  test('inline styles are cleaned like the stylesheet', () => {
    const r = clean(`<div style="color:red;background:url(https://evil.example/a.png);background-image:url('${OURS}')">x</div>`);
    expect(r.html).toContain('color:red');
    expect(r.html).not.toContain('evil.example');
    expect(r.html).toContain('firebasestorage.googleapis.com');
  });
});

describe('cleaning the CSS', () => {
  test('ordinary CSS stays, with media queries, variables and keyframes', () => {
    const css = ':root{--brand:#8B4513}.hero{display:grid;gap:12px;background:linear-gradient(#fff,#eee)}@media (max-width:600px){.hero{display:block}}@keyframes in{from{opacity:0}to{opacity:1}}';
    expect(rules.cleanCss(css)).toEqual({ css, removed: [] });
  });

  test('nothing is loaded from outside: @import, @font-face and foreign url() go', () => {
    const r = rules.cleanCss('@import url("https://evil.example/a.css");@font-face{font-family:x;src:url(https://evil.example/x.woff2)}.a{background:url(https://evil.example/t.gif);color:red}.b{background:url("' + OURS + '")}');
    expect(r.css).not.toContain('evil.example');
    expect(r.css).toContain('color:red');
    expect(r.css).toContain(OURS);
    expect(r.removed.join(' ')).toMatch(/@import/);
    expect(r.removed.join(' ')).toMatch(/@font-face/);
  });

  test.each([
    ['escaped url', '.a{background:u\\72l(https://evil.example/a)}'],
    ['escaped host', '.a{background:url(https://firebasestorage.googleapis.com\\2e evil.example/a)}'],
    ['escaped host in quotes', '.a{background:url("https://firebasestorage.googleapis.com\\2e evil.example/v0/b/circles-app-83b67.firebasestorage.app/o/a")}'],
    ['backslash-dot host in quotes', '.a{background:url("https://firebasestorage.googleapis.com\\.evil.example/v0/b/circles-app-83b67.firebasestorage.app/o/a")}'],
    ['another bucket', '.a{background:url("https://firebasestorage.googleapis.com/v0/b/evil-bucket/o/a.gif")}'],
    ['image-set', '.a{background:image-set("https://evil.example/a.png" 1x)}'],
    ['-webkit-image-set', '.a{background:-webkit-image-set(url(https://evil.example/a.png) 1x)}'],
    ['expression', '.a{width:expression(alert(1))}'],
    ['behavior', '.a{behavior:url(x.htc)}'],
    ['-moz-binding', '.a{-moz-binding:url(https://evil.example/x.xml#x)}'],
    ['javascript url', '.a{background:url("javascript:alert(1)")}'],
    ['protocol-relative', '.a{background:url(//evil.example/a.png)}'],
    ['commented url', '.a{background:ur/**/l(https://evil.example/a.png)}'],
    ['credentials in the address', '.a{background:url(https://firebasestorage.googleapis.com@evil.example/a.png)}']
  ])('%s is removed', (name, css) => {
    const r = rules.cleanCss(css);
    expect(r.css).not.toMatch(/evil|expression|behavior|binding|javascript/i);
  });

  test('the stylesheet can never end its own <style> block', () => {
    const r = rules.cleanCss('.a{content:"</style><script>alert(1)</script>"}');
    expect(r.css).not.toMatch(/<\/style/i);
  });

  test('CSS that can’t be parsed is dropped whole, with a reason', () => {
    const r = rules.cleanCss('.a{color:red}</style><script>alert(1)</script>');
    expect(r.css).toBe('');
    expect(r.removed[0]).toMatch(/could not be read/);
  });
});

describe('the whole design', () => {
  test('a good page comes back cleaned, with notes about blocks left out', () => {
    const r = rules.cleanDesign({ html: '<h1>Sal’s</h1><fc-block name="menu"></fc-block>', css: 'h1{font-family:"Playfair Display"}', fonts: ['Playfair Display:700,400', 'bad;font'], title: '  Sal’s   Bakery ', description: 'Fresh bread.' });
    expect(r.errors).toEqual([]);
    expect(r.design.blocks).toEqual(['menu']);
    expect(r.design.fonts).toEqual([{ family: 'Playfair Display', weights: ['400', '700'] }]);
    expect(r.design.title).toBe('Sal’s Bakery');
    expect(r.notes.join(' ')).toMatch(/waitlist/);
    expect(r.notes.join(' ')).not.toMatch(/No menu block/);
    expect(r.removed.join(' ')).toMatch(/bad;font/);
    expect(rules.fontsHref(r.design.fonts)).toBe('https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;700&display=swap');
  });

  test('empty, oversized and nothing-left pages are refused', () => {
    expect(rules.cleanDesign({ html: ' ' }).errors.length).toBe(1);
    expect(rules.cleanDesign({ html: `<p>${'x'.repeat(rules.MAX_HTML)}</p>` }).errors[0]).toMatch(/too long/);
    expect(rules.cleanDesign({ html: '<script>alert(1)</script>' }).errors[0]).toMatch(/Nothing was left/);
    expect(rules.cleanDesign({ html: '<p>x</p>', css: `.a{color:red}${' '.repeat(rules.MAX_CSS)}` }).errors[0]).toMatch(/CSS is too long/);
  });

  test('blocks are filled where the design placed them; an empty block leaves nothing', () => {
    const html = rules.cleanHtml('<header><fc-block name="name"></fc-block></header><fc-block name="news"></fc-block><fc-block name="menu"></fc-block>').html;
    expect(rules.fillBlocks(html, { name: '<h1>Sal</h1>', news: '', menu: '<main id="menu"></main>' })).toBe('<header><h1>Sal</h1></header><main id="menu"></main>');
  });

  test('the page’s policy narrows pictures to our hosts and lets Google Fonts in only when named', () => {
    const base = "default-src 'self';style-src 'self' 'unsafe-inline';script-src 'self';img-src 'self' data: https: blob:;font-src 'self'";
    const plain = rules.designCsp(base, { fonts: [] });
    expect(plain).toContain("img-src 'self' data: https://firebasestorage.googleapis.com/v0/b/circles-app-83b67.firebasestorage.app/o/ https://favcircles.com https://*.favcircles.com");
    expect(plain).not.toMatch(/img-src[^;]* https:(\s|;|$)/);
    expect(plain).not.toContain('fonts.googleapis.com');
    expect(plain).toContain("script-src 'self'");
    const withFonts = rules.designCsp(base, { fonts: [{ family: 'Inter', weights: [] }] });
    expect(withFonts).toContain("style-src 'self' 'unsafe-inline' https://fonts.googleapis.com");
    expect(withFonts).toContain("font-src 'self' https://fonts.gstatic.com");
  });
});

describe('saving, previewing, publishing', () => {
  const PAGE = { html: '<h1 class="t">Sal’s</h1><fc-block name="menu"></fc-block><script>x()</script>', css: '.t{color:#8B4513}', fonts: ['Inter'] };

  test('a draft is stored cleaned and changes nothing customers see', async () => {
    const r = await designs.saveDraft(VENUE, 'owner', PAGE);
    expect(r.draft.html).not.toContain('<script');
    expect(r.removed.join(' ')).toMatch(/<script>/);
    expect(r.draft.previewUrl).toMatch(/\?preview=/);
    const venue = (await mockDb.collection('stickerVenues').doc('v1').get()).data();
    expect(venue.siteDesign).toBeUndefined();
    expect(await designs.designForPage(venue)).toBeNull();
    // The preview link shows the draft; someone else's token doesn't
    const token = new URL(r.draft.previewUrl).searchParams.get('preview');
    expect((await designs.designForPage(venue, { previewToken: token })).preview).toBe(true);
    expect(designs.previewVenue(token)).toBe('v1');
    expect(await designs.designForPage({ ...venue, venueId: 'v2' }, { previewToken: token })).toBeNull();
    expect(await designs.designForPage(venue, { previewToken: 'nonsense' })).toBeNull();
  });

  test('publishing makes it the site and keeps every version; an old one can be brought back; reset returns the standard page', async () => {
    await designs.saveDraft(VENUE, 'owner', PAGE);
    const first = await designs.publish(VENUE, 'owner');
    expect(first.published.version).toBe(1);
    let venue = (await mockDb.collection('stickerVenues').doc('v1').get()).data();
    expect(venue.siteDesign.on).toBe(true);
    expect((await designs.designForPage(venue)).html).toContain('class="t"');

    await designs.saveDraft(venue, 'owner', { html: '<h1>Second</h1>' });
    expect((await designs.publish(venue, 'owner')).published.version).toBe(2);
    venue = (await mockDb.collection('stickerVenues').doc('v1').get()).data();
    expect((await designs.designForPage(venue)).html).toBe('<h1>Second</h1>');

    const back = await designs.publish(venue, 'owner', { version: 1 });
    expect(back.published.version).toBe(3);
    venue = (await mockDb.collection('stickerVenues').doc('v1').get()).data();
    expect((await designs.designForPage(venue)).html).toContain('class="t"');
    await expect(designs.publish(venue, 'owner', { version: 99 })).rejects.toMatchObject({ code: 'no_version' });

    const view = await designs.overview(venue);
    expect(view.custom).toBe(true);
    expect(view.versions.map((v) => v.version)).toEqual([3, 2, 1]);
    expect(view.versions[0].live).toBe(true);
    expect(view.guide.blocks.map((b) => b.name)).toContain('menu');

    await designs.reset(venue, 'owner');
    venue = (await mockDb.collection('stickerVenues').doc('v1').get()).data();
    expect(await designs.designForPage(venue)).toBeNull();
    expect((await designs.overview(venue)).versions.length).toBe(3);
  });

  test('publishing with no draft is refused', async () => {
    await expect(designs.publish(VENUE, 'owner')).rejects.toMatchObject({ code: 'no_draft' });
  });

  test('a store whose Business ended can’t change its design; one that never started can', async () => {
    mockLive.value = false;
    mockNeverStarted.value = false;
    await expect(designs.saveDraft(VENUE, 'owner', PAGE)).rejects.toMatchObject({ status: 403, code: 'business_required' });
    await expect(designs.publish(VENUE, 'owner')).rejects.toMatchObject({ code: 'business_required' });
    mockNeverStarted.value = true;
    await expect(designs.saveDraft(VENUE, 'owner', PAGE)).resolves.toBeTruthy();
  });

  test('with the switch off nothing is shown or saved', async () => {
    await designs.saveDraft(VENUE, 'owner', PAGE);
    await designs.publish(VENUE, 'owner');
    const venue = (await mockDb.collection('stickerVenues').doc('v1').get()).data();
    process.env.STORE_SITE_DESIGN = '0';
    expect(await designs.designForPage(venue)).toBeNull();
    await expect(designs.saveDraft(venue, 'owner', PAGE)).rejects.toMatchObject({ code: 'site_design_off' });
  });
});

describe('the designed page', () => {
  const P = {
    slug: 'sals-bakery', name: "Sal's Bakery", address: '1 Elm St, Charlotte, NC', phone: '704-555-1212', offeringsLabel: 'Menu',
    menu: { sections: [{ id: 'a', name: 'Bread', items: [{ id: 'i1', name: 'Loaf', price: '5' }] }] }, ordering: { enabled: true, leadMinutes: 15 },
    photos: [], announcements: [], actions: [], waitlist: { enabled: true, quoteMinutes: 10 }, site: { headline: 'Old headline', tagline: null, hide: ['menu'], first: null }
  };
  const design = (html, extra = {}) => ({ ...rules.cleanDesign({ html, css: '.hero{color:red}', ...extra }).design });

  test('the owner’s HTML is the page, live parts where it placed them, ordering still ours', () => {
    const d = design('<section class="hero"><fc-block name="name"></fc-block></section><fc-block name="menu"></fc-block>', { fonts: ['Inter'] });
    const out = pages.renderOrderPage(designs.applyToPage(P, d), { canonicalUrl: 'https://sals-bakery.favcircles.com' });
    expect(out).toContain('<body class="designed">');
    expect(out).toContain('<section class="hero"><h1>Sal&#39;s Bakery</h1></section>');
    expect(out).toContain('data-item-id="i1"');
    expect(out).toContain('id="checkout"');
    expect(out).toContain('.hero{color:red}');
    expect(out).toContain('fonts.googleapis.com/css2?family=Inter');
    expect(out).toContain('Powered by <b>FavCircles</b>');
    // The standard page's choices don't apply to a designed page
    expect(out).not.toContain('Old headline');
    expect(out).not.toContain('fc-block');
  });

  test('a design without the menu block has no ordering; without the waitlist block, no waitlist', () => {
    const out = pages.renderOrderPage(designs.applyToPage(P, design('<h1>Sal</h1>')), { canonicalUrl: 'https://sals-bakery.favcircles.com' });
    expect(out).not.toContain('id="checkout"');
    expect(out).not.toContain('order-page.js');
    expect(out).not.toContain('store-waitlist.js');
  });

  test('a preview says so and is kept out of search', () => {
    const out = pages.renderOrderPage(designs.applyToPage(P, { ...design('<h1>Sal</h1>'), preview: true }), { canonicalUrl: 'https://sals-bakery.favcircles.com' });
    expect(out).toContain('Preview: only people with this link');
    expect(out).toContain('<meta name="robots" content="noindex">');
  });

  test('the standard page is unchanged without a design', () => {
    const out = pages.renderOrderPage({ ...P, site: { hide: [] } }, { canonicalUrl: 'https://sals-bakery.favcircles.com' });
    expect(out).toContain('<body>');
    expect(out).toContain('<div class="wrap">');
    expect(out).not.toContain('designed');
  });
});

describe('fetching a picture from an address someone typed', () => {
  test.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.150', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '224.0.0.1', '192.0.0.8', '192.0.2.1'])('%s is not public', (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });
  test.each(['8.8.8.8', '151.101.1.140', '2606:4700::1111', '192.0.78.167'])('%s is public', (ip) => expect(isPublicAddress(ip)).toBe(true));

  test('only https on the default port, and every address the name resolves to must be public', async () => {
    const lookup = async (host) => ({ 'good.example': [{ address: '8.8.8.8', family: 4 }], 'mixed.example': [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.5', family: 4 }], 'inside.example': [{ address: '169.254.169.254', family: 4 }] })[host];
    await expect(resolvePublic('http://good.example/a.png', { lookup })).rejects.toMatchObject({ code: 'bad_image_url' });
    await expect(resolvePublic('https://good.example:8443/a.png', { lookup })).rejects.toMatchObject({ code: 'bad_image_url' });
    await expect(resolvePublic('https://user:pw@good.example/a.png', { lookup })).rejects.toMatchObject({ code: 'bad_image_url' });
    await expect(resolvePublic('https://127.0.0.1/a.png', { lookup })).rejects.toMatchObject({ code: 'bad_image_url' });
    await expect(resolvePublic('https://inside.example/a.png', { lookup })).rejects.toMatchObject({ code: 'bad_image_url' });
    await expect(resolvePublic('https://mixed.example/a.png', { lookup })).rejects.toMatchObject({ code: 'bad_image_url' });
    expect((await resolvePublic('https://good.example/a.png', { lookup })).address).toBe('8.8.8.8');
  });

  test('a redirect is checked like the first address', async () => {
    const lookup = async (host) => (host === 'good.example' ? [{ address: '8.8.8.8', family: 4 }] : [{ address: '10.0.0.5', family: 4 }]);
    const get = async ({ url }) => (url.pathname === '/hop' ? { redirect: 'https://inside.example/secret' } : { body: Buffer.from('img') });
    await expect(fetchPublicImage('https://good.example/hop', { lookup, get })).rejects.toMatchObject({ code: 'bad_image_url' });
    expect((await fetchPublicImage('https://good.example/a.png', { lookup, get })).toString()).toBe('img');
  });

  test('a picture already on our hosts is used as it is; another is copied in', async () => {
    expect(await designs.importImage(VENUE, 'owner', OURS)).toEqual({ url: OURS, copied: false });
    const png = await require('sharp')({ create: { width: 4, height: 4, channels: 3, background: '#aa5500' } }).png().toBuffer();
    const uploads = [];
    const r = await designs.importImage(VENUE, 'owner', 'https://sals.example/bread.png', { fetchImage: async () => png, upload: async (b64, name) => { uploads.push(name); return OURS; } });
    expect(r).toEqual({ url: OURS, copied: true });
    expect(uploads).toEqual(['store-site.jpg']);
    await expect(designs.importImage(VENUE, 'owner', 'https://sals.example/x.png', { fetchImage: async () => Buffer.from('not a picture'), upload: async () => OURS }))
      .rejects.toMatchObject({ code: 'not_an_image' });
  });
});
