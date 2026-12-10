// A store's menu read from its own website (2026-12-05).
const { readPage, menuPdfLink, gather } = require('../scan/menuFromUrl');
const { resolvePublicPage } = require('../../utils/safeWebFetch');
const { isPublicAddress } = require('../../utils/safeImageFetch');

const PAGE = `<html><head><title>Menu</title><style>.x{}</style><script>var menu = "not this";</script></head><body>
<nav><a href="/order">ORDER ONLINE</a></nav>
<h2>SANDWICHES &ndash; MEATATARIAN</h2>
<div><p>Chicken Torta &#11088;</p><p>Pulled chicken, avocado, provolone on ciabatta</p></div>
<ul><li>Meat $2.99</li><li>Cheese $1.29</li></ul>
<a href="/wp-content/uploads/RhinoDeli_Catering_Menu.pdf">Catering menu</a>
<a href="https://cdn.example.com/RhinoDeli_Menu_Stores.pdf?v=2">Download our menu</a>
</body></html>`;

test('a page’s text keeps its lines, decodes entities and skips scripts and styles', () => {
  const { text, links } = readPage(PAGE, 'https://rhinomarket.com/menu/');
  expect(text).toContain('SANDWICHES – MEATATARIAN');
  expect(text).toContain('Chicken Torta ⭐');
  expect(text.split('\n')).toEqual(expect.arrayContaining(['Meat $2.99', 'Cheese $1.29']));
  expect(text).not.toContain('not this');
  expect(text).not.toContain('.x{}');
  expect(links.map((l) => l.url)).toContain('https://rhinomarket.com/wp-content/uploads/RhinoDeli_Catering_Menu.pdf');
});

test('the menu PDF is the one called a menu, never the catering one', () => {
  const { links } = readPage(PAGE, 'https://rhinomarket.com/menu/');
  expect(menuPdfLink(links).url).toBe('https://cdn.example.com/RhinoDeli_Menu_Stores.pdf?v=2');
  expect(menuPdfLink([{ url: 'https://x.com/catering-menu.pdf', text: '' }])).toBeNull();
  expect(menuPdfLink([{ url: 'https://x.com/a.pdf', text: 'Our menu' }]).url).toBe('https://x.com/a.pdf');
});

test('WordPress.com’s 192.0.78.x is public; the reserved 192.0.0.x and 192.0.2.x are not', () => {
  expect(isPublicAddress('192.0.78.167')).toBe(true);
  expect(isPublicAddress('192.0.0.8')).toBe(false);
  expect(isPublicAddress('192.0.2.10')).toBe(false);
});

test('an address is https (http is upgraded, a bare name gets https) and must be public', async () => {
  const lookup = async (host) => ({ 'good.example': [{ address: '8.8.8.8', family: 4 }], 'inside.example': [{ address: '10.0.0.5', family: 4 }] }[host] || []);
  expect((await resolvePublicPage('good.example/menu', { lookup })).url.toString()).toBe('https://good.example/menu');
  expect((await resolvePublicPage('http://good.example/menu', { lookup })).url.protocol).toBe('https:');
  await expect(resolvePublicPage('https://inside.example/menu', { lookup })).rejects.toMatchObject({ code: 'bad_url' });
  await expect(resolvePublicPage('https://good.example:8080/menu', { lookup })).rejects.toMatchObject({ code: 'bad_url' });
  await expect(resolvePublicPage('ftp://good.example/menu', { lookup })).rejects.toMatchObject({ code: 'bad_url' });
});

test('a page and its menu PDF both go to the reader; a page without a menu costs nothing', async () => {
  const pdf = Buffer.from('%PDF-1.4\n/Type /Page\n%%EOF');
  const fetch = async (url) => (url.endsWith('.pdf?v=2')
    ? { body: pdf, contentType: 'application/pdf', url }
    : { body: Buffer.from(PAGE), contentType: 'text/html', url: 'https://rhinomarket.com/menu/' });
  const got = await gather('rhinomarket.com/menu', { fetch });
  expect(got.text).toContain('Chicken Torta');
  expect(got.sources).toHaveLength(1);
  expect(got.sources[0].mediaType).toBe('application/pdf');
  expect(got.pdfUrl).toBe('https://cdn.example.com/RhinoDeli_Menu_Stores.pdf?v=2');

  const empty = async (url) => ({ body: Buffer.from('<html><body><p>Coming soon</p></body></html>'), contentType: 'text/html', url });
  await expect(gather('https://x.example/', { fetch: empty })).rejects.toMatchObject({ code: 'menu_not_found' });

  // The address itself can be the PDF
  const direct = await gather('https://x.example/menu.pdf', { fetch: async (url) => ({ body: pdf, contentType: 'application/pdf', url }) });
  expect(direct.text).toBeNull();
  expect(direct.sources[0].pages).toBe(1);
});

// Online ordering builders put no menu text in the page (2026-12-10: Square Online)
test('ordering sites that build the menu in the browser are named in the refusal', async () => {
  const { gather, builtInBrowser } = require('../scan/menuFromUrl');
  expect(builtInBrowser('https://finderscoffee.square.site/?location=L21PG7N55Y7AG')).toBe(true);
  expect(builtInBrowser('https://www.toasttab.com/local/rhino')).toBe(true);
  expect(builtInBrowser('https://rhinomarket.com/menu')).toBe(false);
  const fetch = async (url) => ({ url, contentType: 'text/html', body: Buffer.from('<html><body><div id="app"></div></body></html>') });
  await expect(gather('https://finderscoffee.square.site/', { fetch })).rejects.toMatchObject({ code: 'menu_built_in_browser' });
  await expect(gather('https://rhinomarket.com/menu', { fetch })).rejects.toMatchObject({ code: 'menu_not_found' });
});
