// The page a store's code opens in an iPhone's browser, in the look of the
// store's App Clip card (Wes, 2026-12-18)
const { renderStickerLanding, landingCopy, cssUrl } = require('../stickerLandingPage');
const STORE = 'https://apps.apple.com/us/app/favcircles/id1';

test('a store: its name, the card\'s ask and answer, and no rewards wording', () => {
  const html = renderStickerLanding({ code: 'VLT23I', storeName: 'Rhino Market & Deli', appStoreUrl: STORE });
  expect(html).toContain('<h1 class="long">Rhino Market &amp; Deli</h1>');
  expect(html).toContain('<span>Love it here?</span><span>Save us on your map!</span>');
  expect(html).toContain('Save Rhino Market &amp; Deli to your map and share it with friends.');
  expect(html).toContain('>Get the App</a>');
  expect(html).not.toMatch(/reward|points/i);
  expect(html).toContain('content="circles://sticker?code=VLT23I"');
  expect(html).toContain('data-clipboard="favcircles-sticker:VLT23I"');
  expect(html).toContain('<script src="/public/landing.js"></script>');
  // CSP runs no inline script
  expect(html.match(/<script/g)).toHaveLength(1);
});

test('the store\'s photo fills the page; without one, the charcoal street map', () => {
  const withPhoto = renderStickerLanding({ code: 'A', storeName: 'Port', coverUrl: 'https://x.test/a b\'.jpg', appStoreUrl: STORE });
  expect(withPhoto).toContain(`style="background-image:url('https://x.test/a%20b%27.jpg')"`);
  expect(withPhoto).not.toContain('class="grid"');
  const without = renderStickerLanding({ code: 'A', storeName: 'Port', coverUrl: 'http://x.test/a.jpg', appStoreUrl: STORE });
  expect(without).not.toContain('background-image');
  expect(without).toContain('class="grid"');
  expect(cssUrl('javascript:alert(1)')).toBeNull();
});

test('a long name gets the smaller size', () => {
  expect(renderStickerLanding({ code: 'A', storeName: 'The Giddy Goat Coffee Roasters', appStoreUrl: STORE })).toContain('<h1 class="long">');
});

test('a code that is not one store\'s says what FavCircles is, never "here"', () => {
  const html = renderStickerLanding({ code: 'JOINUS', storeName: null, coverUrl: 'https://x.test/a.jpg', appStoreUrl: STORE });
  expect(html).toContain('<span>Build your</span><span class="g">personal map!</span>');
  expect(html).toContain('Save your favorite places and share them with others.');
  expect(html).not.toContain('Love it here');
  expect(html).not.toContain('background-image');
  expect(landingCopy({ storeName: '  ' }).name).toBeNull();
});

test('a flyer\'s coupon is named and carried into the app', () => {
  const html = renderStickerLanding({ code: 'WIN123', storeName: 'Vero', couponTitle: '20% off <any> order', couponId: 'ABCDEF', appStoreUrl: STORE });
  expect(html).toContain('Your coupon: 20% off &lt;any&gt; order');
  expect(html).toContain('content="circles://sticker?code=WIN123&c=ABCDEF"');
  expect(html).toContain('data-clipboard="favcircles-sticker:WIN123;c=ABCDEF"');
});
