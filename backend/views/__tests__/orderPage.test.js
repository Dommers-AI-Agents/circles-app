// The public ordering page (views/orderPage.js): escaped, shareable, CSP-clean.
const pages = require('../orderPage');

const P = {
  slug: 'test-bakery', name: 'Test <b>Bakery</b>', address: '1 Elm St, Charlotte, NC 28202', phone: '(704) 555-0199', website: null,
  coverPhotoUrl: 'https://img/cover.jpg', hours: [{ day: 0, label: 'Sun', text: 'Closed' }], category: 'cafe', offeringsLabel: 'Menu',
  ordering: { enabled: true, leadMinutes: 15, note: null },
  menu: { sections: [{ id: 's1', name: 'Pastries', items: [{ id: 'c', name: 'Croissant </script><script>alert(1)</script>', price: '4', description: 'Butter', tags: ['vegetarian'] }] }, { id: 's2', name: 'Drinks', items: [{ id: 'd', name: 'Coffee', price: '3', tags: [] }] }] },
  globalPlaceId: 'gp1', isTestStore: false
};

test('the page escapes the store and its items, and never carries inline code', () => {
  const html = pages.renderOrderPage(P, { base: '', canonicalUrl: 'https://order.favcircles.com/test-bakery' });
  expect(html).toContain('Test &lt;b&gt;Bakery&lt;/b&gt;');
  expect(html).not.toContain('<b>Bakery</b>');
  expect(html).toContain('<meta property="og:image" content="https://img/cover.jpg">');
  expect(html).toContain('<link rel="canonical" href="https://order.favcircles.com/test-bakery">');
  expect(html).not.toContain('noindex');
  expect(html).toContain('/public/order-page.js');
  // The only script blocks are the data block and the external file
  const scripts = html.match(/<script[^>]*>/g);
  // JSON data blocks (the menu, the waitlist, schema.org LocalBusiness) and our own files only — never inline code
  expect(scripts.every((s) => /type="application\/(ld\+)?json"|src="\/public\//.test(s))).toBe(true);
  expect(html).not.toMatch(/ on\w+="/);
  // The data block can't be broken out of by an item name
  const data = html.match(/<script type="application\/json" id="menu-data">([\s\S]*?)<\/script>/)[1];
  expect(data).not.toContain('<');
  expect(JSON.parse(data).sections[0].items[0].name).toContain('</script>');
  expect(html).toContain('href="https://apps.apple.com/us/app/favcircles/id6746807095" target="_blank" rel="noopener">Get the app');
  expect(html).toContain('href="https://api.favcircles.com/place/gp1" target="_blank" rel="noopener">Have the app? Open this store');
  expect(html).toContain('Place order');
  expect(html).toContain('class="chip on" href="#s-s1"');
});

test('ordering off keeps the menu and drops the cart; a test store is noindex', () => {
  const html = pages.renderOrderPage({ ...P, ordering: null, isTestStore: true }, { base: '/order', canonicalUrl: 'x', noindex: true });
  // The page is the store's website now: the menu stays, with no way to order
  expect(html).toContain('<main id="menu">');
  expect(html).not.toContain('Place order');
  expect(html).not.toContain('order-page.js');
  expect(html).toContain('<meta name="robots" content="noindex">');
  expect(html).toContain('Croissant');
});

test('numeric prices print as $X.XX; words stay as typed', () => {
  expect(pages.priceText('9')).toBe('$9.00');
  expect(pages.priceText('4.50')).toBe('$4.50');
  expect(pages.priceText('$12')).toBe('$12.00');
  expect(pages.priceText(' $ 4.5 ')).toBe('$4.50');
  expect(pages.priceText('MP')).toBe('MP');
  expect(pages.priceText('8 / 14')).toBe('8 / 14');
  expect(pages.priceText(null)).toBe('');
  const html = pages.renderOrderPage({ ...P, menu: { sections: [{ id: 's', name: 'S', items: [{ id: 'a', name: 'Loaf', price: '9', tags: [] }] }] } }, { base: '', canonicalUrl: 'x' });
  expect(html).toContain('<span class="p">$9.00</span>');
});

test('the status shell and the not-found page', () => {
  const status = pages.renderOrderStatusPage({ base: '', orderId: 'abc123' });
  expect(status).toContain('/public/order-status.js');
  expect(status).toContain('"orderId":"abc123"');
  expect(status).toContain('noindex');
  const nf = pages.renderNotFound({ base: '/order' });
  expect(nf).toContain('This store isn’t on FavCircles yet');
});

test('"Get the app" is the store\'s window link, so an iPhone opens that store\'s App Clip', () => {
  const opts = { base: '', canonicalUrl: 'https://order.favcircles.com/test-bakery' };
  const withCode = pages.renderOrderPage({ ...P, windowUrl: 'https://api.favcircles.com/s/WIN123' }, opts);
  expect(withCode).toContain('href="https://api.favcircles.com/s/WIN123" target="_blank" rel="noopener">Get the app');
  expect(withCode).toContain('Have the app? Open this store');
  // No window code, or a link that isn't https: the App Store, as before
  for (const windowUrl of [null, 'javascript:alert(1)']) {
    expect(pages.renderOrderPage({ ...P, windowUrl }, opts))
      .toContain('href="https://apps.apple.com/us/app/favcircles/id6746807095" target="_blank" rel="noopener">Get the app');
  }
});

test('a store that asks for a card loads Stripe’s card form; one that doesn’t never loads Stripe', () => {
  const withCard = pages.renderOrderPage(P, { base: '', canonicalUrl: 'x', cardCheck: { publishableKey: 'pk_live_x' } });
  expect(withCard).toContain('id="cardElement"');
  expect(withCard).toContain('<script src="https://js.stripe.com/v3/"></script>');
  expect(withCard).toContain('never charge it; you pay at the counter');
  const data = JSON.parse(withCard.match(/<script type="application\/json" id="menu-data">([\s\S]*?)<\/script>/)[1]);
  expect(data.cardCheck).toEqual({ publishableKey: 'pk_live_x' });
  // Still no inline code: Stripe's file and our own only
  const scripts = withCard.match(/<script[^>]*>/g);
  expect(scripts.every((s) => /type="application\/(ld\+)?json"|src="\/public\/|src="https:\/\/js\.stripe\.com\/v3\/"/.test(s))).toBe(true);
  const plain = pages.renderOrderPage(P, { base: '', canonicalUrl: 'x' });
  expect(plain).not.toContain('js.stripe.com');
  expect(plain).not.toContain('cardElement');
});

test('a store paid through Square shows totals, tips and Square’s card form, and the right charge timing', () => {
  const payment = { provider: 'square', client: { applicationId: 'sandbox-sq0idb-x', locationId: 'L1', environment: 'sandbox' }, tips: true, tipPercents: [10, 15, 18, 20], taxRateBps: 725, captureOn: 'accept' };
  const html = pages.renderOrderPage(P, { base: '', canonicalUrl: 'x', payment });
  expect(html).toContain('id="sqCard"');
  expect(html).toContain('<script src="https://sandbox.web.squarecdn.com/v1/square.js"></script>');
  expect(html).toContain('data-tip="18"');
  expect(html).toContain('charged when');
  expect(html).not.toContain('You pay at the counter when you pick up');
  const data = JSON.parse(html.match(/<script type="application\/json" id="menu-data">([\s\S]*?)<\/script>/)[1]);
  expect(data.payment).toMatchObject({ provider: 'square', applicationId: 'sandbox-sq0idb-x', locationId: 'L1', taxRateBps: 725, captureOn: 'accept' });
  const pickup = pages.renderOrderPage(P, { base: '', canonicalUrl: 'x', payment: { ...payment, captureOn: 'pickup', tips: false, client: { ...payment.client, environment: 'production' } } });
  expect(pickup).toContain('charged when you pick up');
  expect(pickup).toContain('https://web.squarecdn.com/v1/square.js');
  expect(pickup).not.toContain('data-tip=');
});

test('a store paid through Clover gets Clover’s card fields with its public key', () => {
  const payment = { provider: 'clover', client: { provider: 'clover', apiAccessKey: 'pk_clover', merchantId: 'MERCH1', environment: 'sandbox' }, tips: true, tipPercents: [10, 15, 18, 20], taxRateBps: 725, captureOn: 'accept' };
  const html = pages.renderOrderPage(P, { base: '', canonicalUrl: 'x', payment });
  expect(html).toContain('id="cloverNumber"');
  expect(html).toContain('<script src="https://checkout.sandbox.dev.clover.com/sdk.js"></script>');
  const data = JSON.parse(html.match(/<script type="application\/json" id="menu-data">([\s\S]*?)<\/script>/)[1]);
  expect(data.payment).toMatchObject({ provider: 'clover', apiAccessKey: 'pk_clover', merchantId: 'MERCH1' });
  const sheet = pages.renderPaySheet({ storeName: 'Rhino', client: payment.client, totalCents: 1690 });
  expect(sheet).toContain('paid to the store through Clover');
  expect(sheet).toContain('id="cloverCvv"');
});

test('a store paid through its own Stripe gets Stripe’s Payment Element on its account', () => {
  const payment = { provider: 'stripe', client: { provider: 'stripe', publishableKey: 'pk_live_x', stripeAccount: 'acct_rhino' }, tips: true, tipPercents: [10, 15, 18, 20], taxRateBps: 725, captureOn: 'accept' };
  const html = pages.renderOrderPage(P, { base: '', canonicalUrl: 'x', payment });
  expect(html).toContain('id="stripePay"');
  expect(html).toContain('<script src="https://js.stripe.com/v3/"></script>');
  expect(html).not.toContain('squarecdn');
  const data = JSON.parse(html.match(/<script type="application\/json" id="menu-data">([\s\S]*?)<\/script>/)[1]);
  expect(data.payment).toMatchObject({ provider: 'stripe', publishableKey: 'pk_live_x', stripeAccount: 'acct_rhino', taxRateBps: 725 });
  const sheet = pages.renderPaySheet({ storeName: 'Rhino', client: payment.client, totalCents: 1690 });
  expect(sheet).toContain('id="stripePay"');
  expect(sheet).toContain('paid to the store through Stripe');
});
