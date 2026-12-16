// The store's ordering page (views/orderPage.js): cart, item sheet, checkout.
// CSP disallows inline scripts, so this lives in its own file.
(function () {
  var dataEl = document.getElementById('menu-data');
  if (!dataEl) return;
  var data = JSON.parse(dataEl.textContent);
  var base = data.base || '';
  var slug = data.slug;
  var apiBase = '/order/' + encodeURIComponent(slug);
  var MAX_QTY = 20, MAX_LINES = 50;
  var cartKey = 'fc_cart_' + slug;

  var items = {};
  data.sections.forEach(function (s) { s.items.forEach(function (i) { items[i.id] = i; }); });

  var cart = load();
  var current = null;

  // ---- paying the store through Square (services/payments): totals, tip,
  // Square's own card form plus Apple Pay / Google Pay where they work
  var pay = data.payment;
  var tipPercent = 0;
  var sq = null;
  function cents(p) {
    var m = /^\s*\$?\s*(\d+)(?:[.,](\d{1,2}))?\s*(?:usd)?\s*$/i.exec(String(p || ''));
    return m ? Number(m[1]) * 100 + Number(((m[2] || '') + '00').slice(0, 2)) : null;
  }
  function payTotals() {
    var sub = 0, unpriced = null;
    cart.forEach(function (l) { var c = cents(items[l.itemId].price); if (c === null) unpriced = items[l.itemId].name; else sub += c * l.qty; });
    var tax = Math.round(sub * (pay.taxRateBps || 0) / 10000);
    var tip = pay.tips ? Math.round(sub * tipPercent / 100) : 0;
    // A shipped order adds the store's flat shipping charge (orders/fulfilmentRules)
    var ship = data.fulfilment === 'ship' ? (data.shippingCents || 0) : 0;
    return { subtotal: sub, tax: tax, tip: tip, shipping: ship, total: sub + tax + tip + ship, unpriced: unpriced };
  }
  function dollars(c) { return '$' + (c / 100).toFixed(2); }
  function renderPay() {
    if (!pay) return;
    var t = payTotals();
    document.getElementById('paySubtotal').textContent = dollars(t.subtotal);
    var taxEl = document.getElementById('payTax'); if (taxEl) taxEl.textContent = dollars(t.tax);
    var tipEl = document.getElementById('payTip'); if (tipEl) tipEl.textContent = dollars(t.tip);
    var shipEl = document.getElementById('payShipping'); if (shipEl) shipEl.textContent = t.shipping ? dollars(t.shipping) : 'Free';
    document.getElementById('payTotal').textContent = dollars(t.total);
    var btn = document.getElementById('placeBtn');
    if (btn && !btn.disabled) btn.textContent = 'Pay ' + dollars(t.total) + ' · place order';
    if (sq && sq.request) { try { sq.request.update({ total: { amount: (t.total / 100).toFixed(2), label: pay.storeName || 'Total' } }); } catch (e) { /* wallet sheet not ready */ } }
    if (st && st.elements && t.total > 0) { try { st.elements.update({ amount: t.total }); } catch (e) { /* not mounted yet */ } }
    return t;
  }
  if (pay) {
    document.querySelectorAll('#payTips .chip').forEach(function (b) {
      b.addEventListener('click', function () {
        tipPercent = Number(b.getAttribute('data-tip')) || 0;
        document.querySelectorAll('#payTips .chip').forEach(function (o) { o.classList.toggle('on', o === b); o.setAttribute('aria-checked', String(o === b)); });
        renderPay();
      });
    });
  }
  // ---- paying the store through Stripe: Stripe's Payment Element (card,
  // Apple Pay, Google Pay) on the store's own account; the server makes the
  // held payment for exactly this order, the element confirms it
  var st = null;
  function stripeReady() {
    if (st) return Promise.resolve(st);
    if (!window.Stripe) return Promise.reject({ message: 'The card form didn’t load. Check your connection and reload the page.' });
    var stripe = window.Stripe(pay.publishableKey, { stripeAccount: pay.stripeAccount });
    var t = payTotals();
    var elements = stripe.elements({ mode: 'payment', amount: Math.max(t.total, 50), currency: 'usd', captureMethod: 'manual', paymentMethodTypes: ['card'], appearance: { theme: 'stripe', variables: { borderRadius: '10px' } } });
    // Link adds bank and Klarna tabs even with cards only, and those can't be
    // held for later; cards, Apple Pay and Google Pay stay
    var element = elements.create('payment', { fields: { billingDetails: { name: 'never' } }, wallets: { link: 'never' } });
    element.mount('#stripePay');
    st = { stripe: stripe, elements: elements };
    return Promise.resolve(st);
  }
  // ---- paying the store through Clover: Clover's own card fields (iframes);
  // the card goes only to Clover, which hands back a one-time clv_ token
  var cl = null;
  function cloverReady() {
    if (cl) return Promise.resolve(cl);
    if (!window.Clover) return Promise.reject({ message: 'The card form didn’t load. Check your connection and reload the page.' });
    var clover = new window.Clover(pay.apiAccessKey, { merchantId: pay.merchantId });
    var elements = clover.elements();
    var style = { body: { fontSize: '16px' }, input: { fontSize: '16px' } };
    elements.create('CARD_NUMBER', style).mount('#cloverNumber');
    elements.create('CARD_DATE', style).mount('#cloverDate');
    elements.create('CARD_CVV', style).mount('#cloverCvv');
    elements.create('CARD_POSTAL_CODE', style).mount('#cloverZip');
    cl = { clover: clover };
    return Promise.resolve(cl);
  }
  function payFormReady() {
    if (pay && pay.provider === 'stripe') return stripeReady();
    if (pay && pay.provider === 'clover') return cloverReady();
    return squareReady();
  }

  /** Square's card form, once, the first time the cart opens. */
  function squareReady() {
    if (!pay) return Promise.resolve(null);
    if (sq) return sq.ready;
    if (!window.Square) return Promise.reject({ message: 'The card form didn’t load. Check your connection and reload the page.' });
    sq = {};
    sq.ready = (async function () {
      var payments = window.Square.payments(pay.applicationId, pay.locationId);
      sq.card = await payments.card();
      await sq.card.attach('#sqCard');
      var t = payTotals();
      sq.request = payments.paymentRequest({ countryCode: 'US', currencyCode: 'USD', total: { amount: (t.total / 100).toFixed(2), label: pay.storeName || 'Total' } });
      // Wallets show only where the browser and the store's domain support them
      try {
        sq.applePay = await payments.applePay(sq.request);
        var ap = document.getElementById('sqApplePay');
        ap.hidden = false;
        ap.addEventListener('click', function () { submitWith(sq.applePay); });
      } catch (e) { /* no Apple Pay here */ }
      try {
        sq.googlePay = await payments.googlePay(sq.request);
        await sq.googlePay.attach('#sqGooglePay', { buttonColor: 'black', buttonSizeMode: 'fill' });
        document.getElementById('sqGooglePay').addEventListener('click', function () { submitWith(sq.googlePay); });
      } catch (e) { /* no Google Pay here */ }
      return sq;
    })();
    return sq.ready;
  }

  // ---- card check (the store asks for a card: checked for $0, never charged;
  // services/orders/cardCheckRules). Stripe's card form, with Apple Pay and
  // Google Pay where the browser has them.
  var card = null;
  function cardReady() {
    if (!data.cardCheck) return null;
    if (card) return card;
    if (!window.Stripe) return null;
    var stripe = window.Stripe(data.cardCheck.publishableKey);
    var elements = stripe.elements({
      mode: 'setup', currency: 'usd', setupFutureUsage: 'on_session', paymentMethodTypes: ['card'],
      appearance: { theme: 'stripe', variables: { borderRadius: '10px' } }
    });
    var element = elements.create('payment', {
      // The name the store will see comes from the form above
      fields: { billingDetails: { name: 'never' } },
      terms: { card: 'never' },
      wallets: { link: 'never' }
    });
    element.mount('#cardElement');
    card = { stripe: stripe, elements: elements };
    return card;
  }

  function load() {
    try {
      var raw = JSON.parse(localStorage.getItem(cartKey) || '[]');
      return raw.filter(function (l) { return l && items[l.itemId] && l.qty > 0; });
    } catch (e) { return []; }
  }
  function save() { try { localStorage.setItem(cartKey, JSON.stringify(cart)); } catch (e) { /* private mode */ } }
  function line(id) { for (var i = 0; i < cart.length; i++) if (cart[i].itemId === id) return cart[i]; return null; }
  function priceValue(p) {
    var m = /^\s*\$?\s*(\d+(?:\.\d{1,2})?)\s*(?:usd)?\s*$/i.exec(String(p || ''));
    return m ? parseFloat(m[1]) : null;
  }
  function estimate() {
    var total = 0, partial = false;
    cart.forEach(function (l) { var v = priceValue(items[l.itemId].price); if (v == null) partial = true; else total += v * l.qty; });
    return { total: total, partial: partial };
  }
  function money(n) { return '$' + n.toFixed(2); }
  function priceText(p) { var m = /^\s*\$?\s*(\d+(?:\.\d{1,2})?)\s*$/.exec(String(p || '')); return m ? '$' + Number(m[1]).toFixed(2) : (p || ''); }
  function estimateText() {
    var e = estimate();
    if (!cart.length) return '';
    if (e.total === 0 && e.partial) return 'Priced at the counter';
    return 'About ' + money(e.total) + (e.partial ? '+' : '');
  }

  var bar = document.getElementById('bar');
  function renderBar() {
    var count = cart.reduce(function (n, l) { return n + l.qty; }, 0);
    bar.hidden = count === 0;
    document.getElementById('barCount').textContent = count;
    document.getElementById('barTotal').textContent = estimateText();
    document.querySelectorAll('.item').forEach(function (el) {
      var l = line(el.getAttribute('data-item-id'));
      el.classList.toggle('inCart', !!l);
      var q = el.querySelector('[data-qty]');
      if (q) q.textContent = l ? l.qty : '';
    });
  }

  // ---- item sheet
  var itemDialog = document.getElementById('itemDialog');
  var qtyOut = document.getElementById('qty');
  var noteIn = document.getElementById('itemNote');
  function openItem(id) {
    var it = items[id]; if (!it) return;
    current = id;
    var l = line(id);
    document.getElementById('itemName').textContent = it.name;
    document.getElementById('itemDesc').textContent = it.description || '';
    document.getElementById('itemPrice').textContent = priceText(it.price);
    qtyOut.value = l ? l.qty : 1;
    noteIn.value = l ? (l.note || '') : '';
    document.getElementById('itemAdd').textContent = l ? 'Update' : 'Add to order';
    document.getElementById('itemRemove').hidden = !l;
    itemDialog.hidden = false;
    document.getElementById('itemAdd').focus();
  }
  function closeItem() { itemDialog.hidden = true; current = null; }
  document.querySelectorAll('.item').forEach(function (el) {
    el.addEventListener('click', function () { openItem(el.getAttribute('data-item-id')); });
  });
  document.getElementById('qtyMinus').addEventListener('click', function () { qtyOut.value = Math.max(1, Number(qtyOut.value) - 1); });
  document.getElementById('qtyPlus').addEventListener('click', function () { qtyOut.value = Math.min(MAX_QTY, Number(qtyOut.value) + 1); });
  document.getElementById('itemAdd').addEventListener('click', function () {
    if (!current) return;
    var l = line(current);
    var qty = Math.min(MAX_QTY, Math.max(1, Number(qtyOut.value) || 1));
    var note = noteIn.value.trim().slice(0, 200);
    if (l) { l.qty = qty; l.note = note; }
    else if (cart.length >= MAX_LINES) { alert('That is a lot for one order. Place this one, then start another.'); return; }
    else cart.push({ itemId: current, qty: qty, note: note });
    save(); renderBar(); closeItem();
  });
  document.getElementById('itemRemove').addEventListener('click', function () {
    cart = cart.filter(function (l) { return l.itemId !== current; });
    save(); renderBar(); closeItem();
  });
  document.getElementById('itemClose').addEventListener('click', closeItem);

  // ---- cart + checkout
  var cartDialog = document.getElementById('cartDialog');
  var form = document.getElementById('checkout');
  var errEl = document.getElementById('checkoutError');
  function renderCart() {
    var box = document.getElementById('cartLines');
    box.innerHTML = '';
    cart.forEach(function (l) {
      var it = items[l.itemId];
      var row = document.createElement('div'); row.className = 'row';
      var t = document.createElement('span');
      t.textContent = l.qty + '× ' + it.name + (l.note ? ' · ' + l.note : '');
      var p = document.createElement('span'); p.textContent = priceText(it.price);
      var edit = document.createElement('button'); edit.type = 'button'; edit.className = 'ghost'; edit.textContent = 'Edit';
      edit.addEventListener('click', function () { cartDialog.hidden = true; openItem(l.itemId); });
      row.appendChild(t); row.appendChild(p); row.appendChild(edit);
      box.appendChild(row);
    });
    // Pay-online stores show subtotal/tax/tip/total instead (renderPay)
    var est = document.getElementById('cartTotal');
    if (est) est.textContent = estimateText();
  }
  function fillPickupSlots() {
    var sel = document.getElementById('pickup');
    if (!sel) return; // a shipped or service order has no pickup time
    while (sel.options.length > 1) sel.remove(1);
    var now = new Date();
    var first = new Date(now.getTime() + (data.leadMinutes + 5) * 60000);
    first.setSeconds(0, 0);
    first.setMinutes(Math.ceil(first.getMinutes() / 15) * 15);
    var last = new Date(now.getTime() + 24 * 3600000);
    var fmtDay = function (d) { return d.toDateString() === now.toDateString() ? 'Today' : d.toLocaleDateString([], { weekday: 'short' }); };
    for (var t = first; t < last; t = new Date(t.getTime() + 15 * 60000)) {
      var o = document.createElement('option');
      o.value = t.toISOString();
      o.textContent = fmtDay(t) + ' ' + t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      sel.appendChild(o);
    }
  }
  function openCart() {
    if (!cart.length) return;
    renderCart(); fillPickupSlots(); errEl.textContent = '';
    cartDialog.hidden = false;
    if (pay) {
      var t = renderPay();
      if (t && t.unpriced) errEl.textContent = '“' + t.unpriced + '” has no set price, so this order can’t be paid online. Remove it or contact the store.';
      payFormReady().catch(function (e) { errEl.textContent = (e && e.message) || 'The card form didn’t load. Reload the page.'; });
    }
    if (data.cardCheck && !cardReady()) errEl.textContent = 'The card form didn’t load. Check your connection and reload the page.';
    form.elements.name.focus();
  }
  document.getElementById('viewOrder').addEventListener('click', openCart);
  document.getElementById('cartClose').addEventListener('click', function () { cartDialog.hidden = true; });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { itemDialog.hidden = true; cartDialog.hidden = true; } });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    submitWith(pay ? (sq && sq.card) : null);
  });

  /** Places the order; `method` is Square's card or wallet when the store takes payment online. */
  function submitWith(method) {
    errEl.textContent = '';
    var btn = document.getElementById('placeBtn');
    var body = {
      guest: { name: form.elements.name.value, phone: form.elements.phone.value, email: form.elements.email.value },
      items: cart.map(function (l) { return { itemId: l.itemId, qty: l.qty, note: l.note || undefined }; }),
      note: form.elements.note.value,
      pickup: form.elements.pickup ? form.elements.pickup.value : 'asap',
      website: form.elements.website.value
    };
    if (data.fulfilment === 'ship') {
      var f = form.elements;
      body.shipTo = { name: f.shipName.value, line1: f.shipLine1.value, line2: f.shipLine2.value, city: f.shipCity.value, state: f.shipState.value, zip: f.shipZip.value };
      if (!body.shipTo.line1.trim() || !body.shipTo.city.trim() || !body.shipTo.state.trim() || !body.shipTo.zip.trim()) { errEl.textContent = 'Add the address to ship to.'; return; }
      if (!body.shipTo.name.trim()) body.shipTo.name = body.guest.name;
    }
    if (!body.guest.name.trim()) { errEl.textContent = 'Tell the store who the order is for.'; return; }
    if (!body.guest.phone.trim()) { errEl.textContent = 'Add a phone number the store can call.'; return; }
    btn.disabled = true; btn.textContent = data.cardCheck ? 'Checking your card…' : 'Sending…';
    function post(path, payload) {
      return fetch(apiBase + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, status: r.status, body: j }; }); });
    }
    // The name the store sees with the card; email only when given
    function billingDetails() {
      var d = { name: body.guest.name.trim(), phone: body.guest.phone.trim() };
      var email = (body.guest.email || '').trim();
      if (email) d.email = email;
      return d;
    }
    // A store that asks for a card: the card form checks itself, the
    // server starts a $0 check, Stripe confirms it, and its id goes with
    // the order. Any step that fails stops with its own message.
    function withCard() {
      if (!data.cardCheck) return Promise.resolve(null);
      var c = cardReady();
      if (!c) return Promise.reject({ message: 'The card form didn’t load. Check your connection and reload the page.' });
      return c.elements.submit().then(function (r) {
        if (r.error) throw { message: r.error.message };
        return post('/card-check', { guest: body.guest, items: body.items, pickup: body.pickup, website: body.website });
      }).then(function (res) {
        if (!res.ok || !res.body.success) throw { message: res.body.message || 'Couldn’t check the card. Try again.' };
        return c.stripe.confirmSetup({
          elements: c.elements,
          clientSecret: res.body.data.clientSecret,
          redirect: 'if_required',
          confirmParams: {
            return_url: location.href,
            payment_method_data: { billing_details: billingDetails() }
          }
        });
      }).then(function (r) {
        if (r.error) throw { message: r.error.message || 'That card didn’t go through. Try another card.' };
        if (!r.setupIntent || r.setupIntent.status !== 'succeeded') throw { message: 'That card didn’t go through. Try another card.' };
        btn.textContent = 'Sending…';
        return r.setupIntent.id;
      });
    }
    // Paid through Square: the card (or Apple Pay / Google Pay) becomes a
    // one-time token in Square's form; the server holds it on the store's account
    function withSquare() {
      if (!pay) return Promise.resolve(null);
      var t = payTotals();
      if (t.unpriced) return Promise.reject({ message: '“' + t.unpriced + '” is priced at the counter, so this order can’t be paid online.' });
      return squareReady().then(function () {
        var m = method || sq.card;
        return m.tokenize();
      }).then(function (r) {
        if (!r || r.status !== 'OK') {
          var why = r && r.errors && r.errors[0] && r.errors[0].message;
          throw { message: why || 'Check your card details and try again.' };
        }
        btn.textContent = 'Sending…';
        return r.token;
      });
    }
    // Paid through Stripe: the card form checks itself, the server makes the
    // held payment for this order, Stripe confirms it with the card
    function withStripe() {
      var t = payTotals();
      if (t.unpriced) return Promise.reject({ message: '“' + t.unpriced + '” is priced at the counter, so this order can’t be paid online.' });
      var tip = { percent: tipPercent };
      return stripeReady().then(function () { return st.elements.submit(); }).then(function (r) {
        if (r.error) throw { message: r.error.message };
        return post('/pay-intent', { guest: body.guest, items: body.items, pickup: body.pickup, shipTo: body.shipTo, tip: tip, website: body.website });
      }).then(function (res) {
        if (!res.ok || !res.body.success) throw { message: res.body.message || 'Couldn’t start the payment. Try again.' };
        var d = res.body.data;
        return st.stripe.confirmPayment({
          elements: st.elements, clientSecret: d.clientSecret, redirect: 'if_required',
          confirmParams: { return_url: location.href, payment_method_data: { billing_details: billingDetails() } }
        });
      }).then(function (r) {
        if (r.error) throw { message: r.error.message || 'That card didn’t go through. Try another card.' };
        if (!r.paymentIntent || r.paymentIntent.status !== 'requires_capture') throw { message: 'That card didn’t go through. Try another card.' };
        btn.textContent = 'Sending…';
        return { client: { paymentIntentId: r.paymentIntent.id }, tip: tip };
      });
    }
    // Paid through Clover: Clover's fields make a one-time token for the card
    function withClover() {
      var t = payTotals();
      if (t.unpriced) return Promise.reject({ message: '“' + t.unpriced + '” is priced at the counter, so this order can’t be paid online.' });
      return cloverReady().then(function () { return cl.clover.createToken(); }).then(function (r) {
        if (!r || r.errors || !r.token) {
          var e = r && r.errors; var first = e && (e[Object.keys(e)[0]]);
          throw { message: (typeof first === 'string' && first) || 'Check your card details and try again.' };
        }
        btn.textContent = 'Sending…';
        return { client: { sourceId: r.token }, tip: { percent: tipPercent } };
      });
    }
    function withPayment() {
      if (!pay) return Promise.resolve(null);
      if (pay.provider === 'stripe') return withStripe();
      if (pay.provider === 'clover') return withClover();
      return withSquare().then(function (sourceId) { return { client: { sourceId: sourceId }, tip: { percent: tipPercent } }; });
    }
    withCard()
      .then(function (cardCheckId) {
        if (cardCheckId) body.cardCheckId = cardCheckId;
        return withPayment();
      })
      .then(function (payment) {
        if (payment) body.pay = payment;
        return post('/orders', body);
      })
      .then(function (res) {
        if (!res.ok || !res.body.success) {
          if (res.body.code === 'menu_changed') { errEl.textContent = 'The menu just changed. Reloading it…'; setTimeout(function () { location.reload(); }, 1200); return; }
          errEl.textContent = res.body.message || res.body.error || 'That didn’t go through. Try again.';
          return;
        }
        var d = res.body.data;
        try { localStorage.setItem('fc_order_' + d.order.orderId, d.token); localStorage.removeItem(cartKey); } catch (err) { /* ignore */ }
        location.href = base + '/o/' + encodeURIComponent(d.order.orderId) + '?t=' + encodeURIComponent(d.token);
      })
      .catch(function (err) {
        var offline = !err || err instanceof TypeError || !err.message;
        errEl.textContent = offline ? 'No connection. Check your signal and try again.' : err.message;
      })
      .then(function () { btn.disabled = false; btn.textContent = 'Place order'; if (pay) renderPay(); });
  }

  // ---- category chips follow the scroll
  // The category links only (tip buttons are chips too)
  var chips = document.querySelectorAll('a.chip');
  if (chips.length && 'IntersectionObserver' in window) {
    var byId = {};
    chips.forEach(function (c) { byId[c.getAttribute('href').slice(1)] = c; });
    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        chips.forEach(function (c) { c.classList.remove('on'); });
        var c = byId[en.target.id]; if (c) { c.classList.add('on'); c.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); }
      });
    }, { rootMargin: '-64px 0px -70% 0px' });
    document.querySelectorAll('section.menu').forEach(function (s) { obs.observe(s); });
  }

  renderBar();
})();
