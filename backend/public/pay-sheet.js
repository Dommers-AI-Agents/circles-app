// The app's card sheet (views/orderPage.renderPaySheet): Square's own card
// form, with Apple Pay where the device and the store's domain allow it. It
// never sends the card anywhere but Square; the one-time token goes back to
// the app (WKWebView message "fcPay"), which places the order with it.
(function () {
  var dataEl = document.getElementById('pay-data');
  if (!dataEl) return;
  var d = JSON.parse(dataEl.textContent);
  var errEl = document.getElementById('payError');
  var btn = document.getElementById('payBtn');
  function toApp(msg) {
    try { window.webkit.messageHandlers.fcPay.postMessage(msg); } catch (e) { errEl.textContent = 'Open this from the FavCircles app.'; }
  }
  btn.addEventListener('click', function () { if (onPay) onPay(); });
  document.getElementById('payCancel').addEventListener('click', function () { toApp({ cancel: true }); });
  var onPay = null;

  // Stripe: the app made the held payment and put its secret in the #fragment
  if (d.provider === 'stripe') {
    var secret = new URLSearchParams(location.hash.slice(1)).get('cs');
    if (!window.Stripe || !secret) { errEl.textContent = 'The card form didn’t load. Close this and try again.'; return; }
    var stripe = window.Stripe(d.publishableKey, { stripeAccount: d.stripeAccount });
    var elements = stripe.elements({ clientSecret: secret, appearance: { theme: window.matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'stripe' } });
    // Cards, Apple Pay and Google Pay; no Link (its bank and Klarna tabs can't be held)
    elements.create('payment', { wallets: { link: 'never' } }).mount('#stripePay');
    btn.disabled = false;
    toApp({ ready: true });
    onPay = async function () {
      errEl.textContent = '';
      btn.disabled = true;
      var r = await stripe.confirmPayment({ elements: elements, redirect: 'if_required', confirmParams: { return_url: location.href.split('#')[0] } });
      if (r.error || !r.paymentIntent || r.paymentIntent.status !== 'requires_capture') {
        errEl.textContent = (r.error && r.error.message) || 'That card didn’t go through. Try another card.';
        btn.disabled = false;
        return;
      }
      toApp({ token: r.paymentIntent.id });
    };
    return;
  }

  // Clover: its own card fields make a one-time clv_ token for the app
  if (d.provider === 'clover') {
    if (!window.Clover) { errEl.textContent = 'The card form didn’t load. Close this and try again.'; return; }
    var clover = new window.Clover(d.apiAccessKey, { merchantId: d.merchantId });
    var els = clover.elements();
    var st = { body: { fontSize: '16px' }, input: { fontSize: '16px' } };
    els.create('CARD_NUMBER', st).mount('#cloverNumber');
    els.create('CARD_DATE', st).mount('#cloverDate');
    els.create('CARD_CVV', st).mount('#cloverCvv');
    els.create('CARD_POSTAL_CODE', st).mount('#cloverZip');
    btn.disabled = false;
    toApp({ ready: true });
    onPay = async function () {
      errEl.textContent = '';
      btn.disabled = true;
      var r = await clover.createToken();
      if (!r || r.errors || !r.token) {
        var e = r && r.errors; var first = e && e[Object.keys(e)[0]];
        errEl.textContent = (typeof first === 'string' && first) || 'Check your card details and try again.';
        btn.disabled = false;
        return;
      }
      toApp({ token: r.token });
    };
    return;
  }

  if (!window.Square) { errEl.textContent = 'The card form didn’t load. Check your connection and try again.'; return; }
  var card = null; var applePay = null;
  (async function () {
    try {
      var payments = window.Square.payments(d.applicationId, d.locationId);
      card = await payments.card();
      await card.attach('#sqCard');
      btn.disabled = false;
      try {
        var req = payments.paymentRequest({ countryCode: 'US', currencyCode: 'USD', total: { amount: (d.totalCents / 100).toFixed(2), label: d.storeName || 'Total' } });
        applePay = await payments.applePay(req);
        var ap = document.getElementById('sqApplePay');
        ap.hidden = false;
        ap.addEventListener('click', function () { pay(applePay); });
      } catch (e) { /* no Apple Pay here */ }
      toApp({ ready: true });
    } catch (e) {
      errEl.textContent = 'The card form didn’t load. Close this and try again.';
    }
  })();
  async function pay(method) {
    errEl.textContent = '';
    btn.disabled = true;
    try {
      var r = await method.tokenize();
      if (r.status !== 'OK') {
        var why = r.errors && r.errors[0] && r.errors[0].message;
        throw new Error(why || 'Check your card details and try again.');
      }
      toApp({ token: r.token });
    } catch (e) {
      errEl.textContent = e.message || 'That didn’t work. Try again.';
      btn.disabled = false;
    }
  }
  onPay = function () { if (card) pay(card); };
})();
