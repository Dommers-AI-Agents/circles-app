// The share pages' scripts (public/*.js) build HTML from what the API
// answers. Every value must be escaped where it lands (security review
// 2026-12-18: circle-share.js wrote a place's photo address into src="" as
// it came). Run here against a stand-in page.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
const flush = () => new Promise((resolve) => setImmediate(resolve));

function page(pathname, answer) {
  const content = { innerHTML: '' };
  const metas = {};
  const document = {
    title: '',
    getElementById: () => content,
    querySelector: (selector) => (metas[selector] = metas[selector] || { content: '' })
  };
  const sandbox = {
    document, URL, console: { error: () => {}, log: () => {} }, encodeURIComponent, isFinite, Number, String, JSON,
    navigator: {}, alert: () => {},
    fetch: async () => ({ ok: true, status: 200, json: async () => answer })
  };
  sandbox.window = { location: { pathname, href: `https://api.favcircles.com${pathname}` } };
  return { sandbox, content };
}

// What an attacker controls: every string the page shows
const EVIL = 'x" onerror="alert(1)" a="';
const TAG = '<img src=x onerror=alert(1)>';

/** Attribute values of every tag in `html`, failing on any attribute that isn't quoted and known. */
function attributesOf(html) {
  const found = [];
  for (const tag of html.match(/<[a-zA-Z][^>]*>/g) || []) {
    const rest = tag.replace(/^<[a-zA-Z0-9-]+/, '').replace(/\/?>$/, '');
    const leftover = rest.replace(/\s+([a-zA-Z-]+)="([^"]*)"/g, (m, name, value) => { found.push({ name: name.toLowerCase(), value }); return ''; });
    expect(leftover.trim()).toBe('');
  }
  return found;
}

describe('circle-share.js', () => {
  async function render(data) {
    const { sandbox, content } = page('/circle/c1', data);
    vm.runInNewContext(read('circle-share.js'), sandbox);
    await flush(); await flush();
    return content.innerHTML;
  }

  test('a hostile photo address, name, note or privacy value cannot add an attribute or a tag', async () => {
    const html = await render({
      circle: { id: `c1${EVIL}`, name: TAG, description: TAG, creatorName: '<b>', privacy: `public${EVIL}` },
      places: [
        { name: EVIL, address: TAG, category: TAG, notes: TAG, photoUrl: `https://example.com/p.jpg${EVIL}`, location: { lat: `1${EVIL}`, lng: 2 } },
        { name: 'Plain', photoUrl: 'javascript:alert(1)' },
        { name: 'Data', photoUrl: 'data:text/html,<script>alert(1)</script>' },
        { name: 'Http', photoUrl: 'http://example.com/p.jpg' },
        { name: 'Odd', photoUrl: { toString: () => 'https://x" onerror="alert(1)' } }
      ]
    });
    const attrs = attributesOf(html);
    // The only handlers are the two the page writes itself
    const handlers = attrs.filter((a) => a.name.startsWith('on'));
    expect(handlers.map((h) => `${h.name}=${h.value}`).sort()).toEqual(['onclick=shareCircle()', "onerror=this.style.display='none'"]);
    // One picture: the https one, its quotes escaped; none for javascript:, data:, http: or a non-string
    const pictures = attrs.filter((a) => a.name === 'src');
    expect(pictures).toHaveLength(1);
    expect(pictures[0].value.startsWith('https://example.com/p.jpg')).toBe(true);
    expect(pictures[0].value).not.toMatch(/["<>]/);
    // No tag the page didn't write
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    // Links are the app's own scheme or https
    for (const link of attrs.filter((a) => a.name === 'href')) expect(link.value).toMatch(/^(circles:\/\/circle\/|https:\/\/)/);
    expect(attrs.find((a) => a.name === 'class' && a.value.startsWith('privacy-badge')).value).toBe('privacy-badge privacy-publicxonerroralert1a');
  });

  test('an ordinary circle still shows its picture and map links', async () => {
    const html = await render({
      circle: { id: 'c1', name: 'Date night', creatorName: 'wes', privacy: 'public' },
      places: [{ name: 'Sal’s & Co', address: '1 Main St', photoUrl: 'https://firebasestorage.googleapis.com/v0/b/b/o/p%2Fa.jpg?alt=media&token=t', location: { lat: 35.2, lng: -80.8 } }]
    });
    expect(html).toContain('src="https://firebasestorage.googleapis.com/v0/b/b/o/p%2Fa.jpg?alt=media&amp;token=t"');
    expect(html).toContain('href="https://maps.apple.com/?ll=35.2,-80.8&amp;q=Sal%E2%80%99s%20%26%20Co"');
    expect(html).toContain('href="circles://circle/c1"');
    expect(html).toContain('privacy-public');
    expect(html).toContain('Sal’s &amp; Co');
    expect(html).toContain('>\n                                W\n');
  });
});

describe('video-share.js', () => {
  async function render(data) {
    const { sandbox, content } = page('/share/video/v1', { success: true, data });
    vm.runInNewContext(read('video-share.js'), sandbox);
    await flush(); await flush();
    return content.innerHTML;
  }
  test('only an https preview picture is shown, escaped', async () => {
    expect(await render({ title: TAG, thumbnailUrl: 'javascript:alert(1)' })).not.toContain('<img');
    const html = await render({ title: TAG, userDisplayName: EVIL, placeName: TAG, thumbnailUrl: `https://example.com/t.jpg${EVIL}` });
    const attrs = attributesOf(html);
    expect(attrs.filter((a) => a.name.startsWith('on'))).toEqual([]);
    expect(attrs.filter((a) => a.name === 'src')).toHaveLength(1);
    expect(html).not.toContain('<img src=x');
  });
});
