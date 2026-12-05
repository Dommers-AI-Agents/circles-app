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
  btn.addEventListener('click', function () { if (card) pay(card); });
  document.getElementById('payCancel').addEventListener('click', function () { toApp({ cancel: true }); });
})();
