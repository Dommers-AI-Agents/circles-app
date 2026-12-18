// The waitlist on a store's web pages: join with a name, party size and email;
// then the place in line, polled every 15 s. The entry's token lives in
// localStorage so a reopened tab finds its spot.
// Joining takes the store's QR (Wes, 2026-12-04): the QR page
// (views/storePage.js) carries `presence`, minted when the QR was opened, and
// joins at /order/api/waitlist/join. The order page (views/orderPage.js) has
// no form, only a spot already taken; `data.joinUrl` null = no form.
(function () {
  var box = document.getElementById('waitlist');
  if (!box) return;
  var data = JSON.parse(document.getElementById('waitlist-data').textContent);
  var form = document.getElementById('waitlistForm');
  var status = document.getElementById('waitlistStatus');
  var err = document.getElementById('waitlistError');
  var leaveBtn = document.getElementById('waitlistLeave');
  var key = data.key || ('favcircles.waitlist.' + data.slug);
  var joinUrl = data.joinUrl || null;
  var orderLink = document.getElementById('waitlistOrder');
  if (!joinUrl) form.hidden = true;
  // "No thanks" on the QR page: not waiting, so the offer goes away
  var no = document.getElementById('waitlistNo');
  if (no) no.addEventListener('click', function () { box.hidden = true; });
  var timer = null;

  function saved() { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; } }
  function remember(v) { try { v ? localStorage.setItem(key, JSON.stringify(v)) : localStorage.removeItem(key); } catch (e) {} }

  function show(entry) {
    var open = entry.status === 'waiting' || entry.status === 'notified';
    form.hidden = open || !joinUrl;
    if (orderLink) orderLink.hidden = !open;
    var scanNote = document.getElementById('waitlistScan');
    if (scanNote) scanNote.hidden = open;
    status.hidden = !open && entry.status !== 'seated';
    leaveBtn.hidden = !open;
    // Only whole numbers from the answer are written into the page
    var num = function (v) { var n = parseInt(v, 10); return isFinite(n) && n > 0 ? n : 0; };
    if (entry.status === 'notified') {
      status.innerHTML = '<p class="big">Your table is ready</p><p class="sub">Head to the host stand — they’ll hold it for ' + (num(entry.holdMinutes) || 15) + ' minutes.</p>';
    } else if (open) {
      var place = num(entry.position) ? 'You’re #' + num(entry.position) + ' in line' : 'You’re in line';
      var wait = num(entry.estimateMinutes) ? ' · about ' + num(entry.estimateMinutes) + ' min' : '';
      status.innerHTML = '<p class="big">' + place + wait + '</p><p class="sub">Party of ' + (num(entry.partySize) || 1) + '. We’ll email you the moment your table is ready.</p>';
    } else if (entry.status === 'seated') {
      status.innerHTML = '<p class="big">Enjoy!</p><p class="sub">You’re seated.</p>';
    } else {
      status.hidden = true;
      remember(null);
    }
  }

  function poll(s) {
    clearTimeout(timer);
    fetch(data.base + '/api/waitlist/' + encodeURIComponent(s.entryId) + '?t=' + encodeURIComponent(s.token))
      .then(function (r) { return r.json(); })
      .then(function (body) {
        if (!body.success) { remember(null); form.hidden = !joinUrl; status.hidden = true; leaveBtn.hidden = true; return; }
        show(body.data);
        if (body.data.status === 'waiting' || body.data.status === 'notified') timer = setTimeout(function () { poll(s); }, 15000);
      })
      .catch(function () { timer = setTimeout(function () { poll(s); }, 30000); });
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    err.textContent = '';
    var f = new FormData(form);
    var btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    fetch(joinUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ venueId: data.venueId, presence: data.presence, name: f.get('name'), email: f.get('email'), partySize: Number(f.get('party')), website: f.get('website') })
    })
      .then(function (r) { return r.json(); })
      .then(function (body) {
        btn.disabled = false;
        if (!body.success) { err.textContent = body.message || 'Couldn’t join the line. Ask at the host stand.'; return; }
        var s = { entryId: body.data.entry.entryId, token: body.data.token };
        remember(s);
        show(body.data.entry);
        poll(s);
      })
      .catch(function () { btn.disabled = false; err.textContent = 'Couldn’t reach the store just now. Try again.'; });
  });

  leaveBtn.addEventListener('click', function () {
    var s = saved();
    if (!s) return;
    fetch(data.base + '/api/waitlist/' + encodeURIComponent(s.entryId) + '/leave?t=' + encodeURIComponent(s.token), { method: 'POST' })
      .then(function () { remember(null); clearTimeout(timer); form.hidden = !joinUrl; status.hidden = true; leaveBtn.hidden = true; if (orderLink) orderLink.hidden = true; });
  });

  var existing = saved();
  if (existing) poll(existing);
})();
