// FavCircles admin dashboard (served at /admin/app.js; the page's CSP allows no inline script)
(() => {
  const API = '/api';
  const TOKEN_KEY = 'fcAdminToken';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (n) => (n == null ? '–' : Number(n).toLocaleString());
  const money = (cents) => `$${(Number(cents || 0) / 100).toFixed(2)}`;
  const ago = (iso) => {
    if (!iso) return '–';
    const s = (Date.now() - new Date(iso)) / 1000;
    if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
    if (s < 86400) return `${Math.round(s / 3600)}h ago`;
    if (s < 86400 * 60) return `${Math.round(s / 86400)}d ago`;
    return new Date(iso).toLocaleDateString();
  };
  const date = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '–');

  let token = null;
  try { token = sessionStorage.getItem(TOKEN_KEY); } catch (e) {}
  const charts = {};
  let tab = 'overview';
  let peopleRows = [];
  let sortKey = 'lastSeen';
  let sortDir = -1;

  async function api(path) {
    const res = await fetch(API + path, { headers: { Authorization: `Bearer ${token}` } });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) { signOut(); throw new Error('Your session ended. Sign in again.'); }
    if (res.status === 403) { signOut(body.message || "This account isn't an admin."); throw new Error('not admin'); }
    if (!res.ok || body.success === false) throw new Error(body.message || `Request failed (${res.status})`);
    return body;
  }

  function show(view) {
    $('#loginView').classList.toggle('hidden', view !== 'login');
    $('#appView').classList.toggle('hidden', view !== 'app');
  }

  function signOut(message) {
    token = null;
    try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) {}
    $('#loginErr').textContent = message || '';
    show('login');
  }

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#loginErr').textContent = '';
    $('#signInBtn').disabled = true;
    $('#signInBtn').innerHTML = '<span class="spinner" aria-hidden="true"></span>Signing in…';
    try {
      const res = await fetch(`${API}/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: $('#email').value.trim(), password: $('#password').value })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.token) throw new Error(body.message || 'That email and password didn’t match.');
      // Trade the app's full sign-in for a dashboard-only one; the full
      // token is used once here and never stored in the browser.
      const issued = await fetch(`${API}/admin/dashboard/handoff`, { method: 'POST', headers: { Authorization: `Bearer ${body.token}` } });
      const issuedBody = await issued.json().catch(() => ({}));
      if (issued.status === 403) throw new Error("This account isn't an admin.");
      if (!issued.ok || !issuedBody.code) throw new Error(issuedBody.message || 'Could not open the dashboard.');
      const traded = await fetch(`${API}/admin/dashboard/handoff/redeem`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: issuedBody.code })
      });
      const tradedBody = await traded.json().catch(() => ({}));
      if (!traded.ok || !tradedBody.token) throw new Error(tradedBody.message || 'Could not open the dashboard.');
      token = tradedBody.token;
      try { sessionStorage.setItem(TOKEN_KEY, token); } catch (e) {}
      await api('/admin/dashboard/me');
      $('#password').value = '';
      show('app');
      load();
    } catch (err) {
      if (err.message !== 'not admin') $('#loginErr').textContent = err.message;
    } finally {
      $('#signInBtn').disabled = false;
      $('#signInBtn').textContent = 'Sign in';
    }
  });

  /** Shows a spinner and a label on a button while `work` runs. */
  async function busy(button, label, work) {
    const original = button.dataset.label || button.textContent;
    button.dataset.label = original;
    button.disabled = true;
    button.classList.add('busy');
    button.innerHTML = `<span class="spinner" aria-hidden="true"></span>${esc(label)}`;
    try {
      return await work();
    } finally {
      button.classList.remove('busy');
      button.textContent = button.dataset.label;
      button.disabled = false;
    }
  }

  /** After a code is sent: "Send another code in 30s", counting down. */
  function cooldown(button, seconds) {
    button.disabled = true;
    let left = seconds;
    const tick = () => {
      if (left <= 0) { button.disabled = false; button.textContent = 'Send another code'; button.dataset.label = 'Send another code'; return; }
      button.textContent = `Send another code in ${left}s`;
      left -= 1;
      setTimeout(tick, 1000);
    };
    tick();
  }

  // Sign in with an emailed code instead of a password
  const showForm = (code) => {
    $('#loginForm').classList.toggle('hidden', code);
    $('#codeForm').classList.toggle('hidden', !code);
    if (code && !$('#codeEmail').value) $('#codeEmail').value = $('#email').value;
  };
  $('#useCode').addEventListener('click', () => showForm(true));
  $('#usePassword').addEventListener('click', () => showForm(false));
  const post = async (path, body) => {
    const res = await fetch(`${API}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const b = await res.json().catch(() => ({}));
    if (!res.ok || b.success === false) throw new Error(b.message || 'Something went wrong. Try again.');
    return b;
  };
  $('#sendCode').addEventListener('click', async () => {
    const err = $('#codeErr');
    err.classList.remove('ok');
    err.textContent = '';
    let sent = false;
    try {
      await busy($('#sendCode'), 'Sending code…', () => post('/admin/dashboard/email-code/request', { email: $('#codeEmail').value.trim() }));
      sent = true;
      err.classList.add('ok');
      err.textContent = '✓ If that email belongs to an admin, a code is on its way. Check your inbox (and spam). It works for 10 minutes.';
      $('#codeStep').classList.remove('hidden');
      $('#code').focus();
    } catch (e) {
      err.textContent = e.message;
    }
    if (sent) cooldown($('#sendCode'), 30);
  });
  $('#codeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#codeErr');
    err.classList.remove('ok');
    err.textContent = '';
    try {
      const b = await busy($('#verifyCode'), 'Checking code…', () => post('/admin/dashboard/email-code/verify', { email: $('#codeEmail').value.trim(), code: $('#code').value }));
      token = b.token;
      try { sessionStorage.setItem(TOKEN_KEY, token); } catch (x) {}
      $('#code').value = '';
      show('app');
      load();
    } catch (x) {
      err.textContent = x.message;
    }
  });

  const TABS = ['overview', 'daily', 'people', 'web', 'reels', 'search', 'security', 'money', 'messaging', 'instagram', 'approvals', 'kit'];

  // Sales kit tab: the list comes from the server (config/salesKit.js), so
  // only a signed-in admin sees it; the files are on favcircles.com
  function renderKit(d) {
    $('#kitSections').innerHTML = (d.sections || []).map((sec) => `<section class="card">
        <h2>${esc(sec.title)}</h2>
        <div class="print-grid">${sec.items.map((m) => `<div class="print-item">
            ${m.thumb ? `<a href="${esc(m.url)}" target="_blank" rel="noopener"><img src="${esc(m.thumb)}" alt="${esc(m.title)} preview" loading="lazy"></a>` : ''}
            <b>${esc(m.title)}</b>
            <div class="sub muted" style="white-space:normal">${esc(m.sub)}</div>
            ${m.url ? `<div class="actions"><a href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.action || 'Open')}</a></div>` : ''}
          </div>`).join('')}</div>
      </section>`).join('');
  }

  $('#signOut').addEventListener('click', () => signOut());
  $('#range').addEventListener('change', () => load());
  $('#refresh').addEventListener('click', () => load(true));
  document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => {
    tab = b.dataset.tab;
    document.querySelectorAll('nav button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    TABS.forEach((t) => $(`#tab-${t}`).classList.toggle('hidden', t !== tab));
    load();
  }));

  const q = () => `days=${$('#range').value}`;

  async function load(fresh = false) {
    const f = fresh ? '&fresh=true' : '';
    const refresh = $('#refresh');
    refresh.disabled = true;
    refresh.innerHTML = '<span class="spinner light" aria-hidden="true"></span>Loading…';
    document.body.classList.add('loading');
    try {
      if (tab === 'overview') renderOverview(await api(`/admin/dashboard/overview?${q()}${f}`));
      if (tab === 'people') { const d = await api(`/admin/dashboard/people?${f.slice(1)}`); peopleRows = d.rows; renderPeople(); }
      if (tab === 'daily') renderDaily(await api(`/admin/dashboard/daily?days=${Math.min(90, Math.max(14, parseInt($('#range').value, 10) || 14))}${f}`));
      if (tab === 'web') renderWeb(await api(`/admin/dashboard/web-visitors?${q()}${f}`));
      if (tab === 'reels') renderReels(await api(`/admin/dashboard/reels${fresh ? '?fresh=true' : ''}`));
      if (tab === 'search') renderSearch(await api(`/admin/dashboard/search?days=${Math.min(90, Math.max(1, parseInt($('#range').value, 10) || 14))}`));
      if (tab === 'security') renderSecurity(await api(`/admin/dashboard/security?days=${Math.min(90, parseInt($('#range').value, 10) || 7)}`));
      if (tab === 'money') renderMoney(await api(`/admin/dashboard/money?${q()}${f}`));
      if (tab === 'messaging') {
        const [msg, eh, ee] = await Promise.all([api(`/admin/dashboard/messaging?${q()}${f}`), api('/admin/dashboard/email-health'), api('/admin/dashboard/email-engagement?days=30')]);
        renderMessaging(msg);
        renderEmailHealth(eh);
        renderEmailEngagement(ee);
      }
      if (tab === 'kit') renderKit(await api('/admin/dashboard/sales-kit'));
      if (tab === 'approvals') { renderApprovals(await api('/admin/dashboard/place-approvals')); renderRequests(await api('/admin/dashboard/requests')); }
      if (tab === 'instagram') renderInstagram(await api('/admin/dashboard/instagram'));
    } catch (err) {
      if (err.message !== 'not admin') console.warn(err);
    } finally {
      refresh.disabled = false;
      refresh.textContent = '↻ Refresh';
      document.body.classList.remove('loading');
    }
  }

  // Reels for You tab: is the feed's feedback good or poor? (services/adminAnalytics/reels).
  // Always the last 14 days; a "visit" is one person's reels on one New York day.
  function renderReels(d) {
    const t = d.totals;
    const v = d.verdict;
    const advice = { healthy: 'Keep it on.', watch: 'Keep an eye on it.', poor: 'Think about turning it off, or fix what is flagged.', early: 'Check back in a few days.' }[v.status] || '';
    $('#reelsVerdict').innerHTML = `<span class="pill ${esc(v.status)}">${esc(v.label)}</span><div><b>${esc(advice)}</b>
      ${v.reasons.length ? `<ul>${v.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : '<div class="muted">Every check is in the healthy range.</div>'}</div>`;
    const f = t.feedback;
    $('#reelsKpis').innerHTML = [
      kpi('Viewers', fmt(t.viewers), `${fmt(t.viewerDays)} visits · ${fmt(t.events)} reels`),
      kpi('Reels per visit', t.reelsPerViewerDay == null ? '–' : t.reelsPerViewerDay.toFixed(1), 'visit = one person, one day'),
      kpi('Watch time per visit', dur(t.watchMsPerViewerDay), `${pct(t.completionRate)} of reels watched to the end`),
      kpi('Swiped away fast', pct(t.fastSkipRate), `${fmt(t.fastSkips)} reels left in under 2 s`),
      kpi('Left within 10 s', pct(t.leftWithin10sRate), `${fmt(t.leftWithin10s)} visits under 10 s in all`),
      kpi('Likes', fmt(f.liked), `${pct(f.likeRate)} of reels · ${fmt(f.notForMe + f.hidden)} not for me / hidden`)
    ].join('');
    $('#reelsStamp').textContent = `Numbers as of ${new Date(d.loadedAt).toLocaleTimeString()} · last 14 days (${d.window.from} to ${d.window.to}, New York days; the range menu doesn't apply) · a visit is one person's reels on one day · test accounts aren't counted`
      + (d.capped ? ` · only the newest ${fmt(d.maxBatches)} uploads were read` : '') + (d.readPath === 'per-person' ? ' · read person by person (the index is still building)' : '');
    lineChart('chartReels', d.byDay.map((r) => short(r.day)), [
      { label: 'Viewers', data: d.byDay.map((r) => r.viewers), backgroundColor: '#4FD1C5' }
    ], 'bar');
    const isCount = (c) => c.key === 'reelsPerViewerDay';
    const show = (c, x) => (x == null ? '–' : isCount(c) ? Number(x).toFixed(1) : pct(x));
    const rule = (c) => `healthy ${c.better === 'lower' ? '≤' : '≥'} ${show(c, c.healthy)} · poor ${c.better === 'lower' ? '≥' : '≤'} ${show(c, c.poor)}`;
    table('#reelsChecks', [{ label: 'Check' }, { label: 'Now', num: true }, { label: 'Lines' }, { label: '' }],
      v.checks.map((c) => `<tr><td>${esc(c.label)}</td><td class="num">${esc(show(c, c.value))}</td><td class="muted">${esc(rule(c))}</td><td>${c.status ? `<span class="pill ${esc(c.status)}">${esc(c.status)}</span>` : '<span class="muted">–</span>'}</td></tr>`));
    table('#reelsFeedback', [{ label: 'What' }, { label: 'Count', num: true }, { label: 'Of reels shown', num: true }], [
      ['Liked', f.liked, f.likeRate], ['Not for me', f.notForMe, f.notForMeRate], ['Hidden', f.hidden, f.hiddenRate],
      ['Hid the whole channel', f.hideChannel, t.events ? f.hideChannel / t.events : null], ['Reported', f.reported, f.reportedRate], ["Wouldn't play", f.unplayable, t.unplayableRate]
    ].map(([label, n, r]) => `<tr><td>${esc(label)}</td><td class="num">${fmt(n)}</td><td class="num">${pct(r)}</td></tr>`));
    const kindName = { youtube: 'YouTube clips', moment: "Friends' Moments" };
    table('#reelsKinds', [{ label: 'Kind' }, { label: 'Reels', num: true }, { label: 'Share', num: true }, { label: 'Watched to end', num: true }, { label: 'Swiped fast', num: true }],
      d.kinds.map((k) => `<tr><td>${esc(kindName[k.kind] || k.kind)}</td><td class="num">${fmt(k.events)}</td><td class="num">${pct(k.share)}</td><td class="num">${pct(k.completionRate)}</td><td class="num">${pct(k.fastSkipRate)}</td></tr>`));
    const tr = d.trend;
    const one = (x) => (x == null ? '–' : x.toFixed(1));
    const side = (s, key, f2) => (s ? f2(s[key]) : '–');
    table('#reelsTrend', [{ label: '' }, { label: 'Last 7', num: true }, { label: 'Before', num: true }],
      (tr.last7 || tr.previous7) ? [
        ['Viewers', 'viewers', fmt], ['Reels', 'events', fmt], ['Reels per visit', 'reelsPerViewerDay', one], ['Watch time per visit', 'watchMsPerViewerDay', dur],
        ['Swiped away fast', 'fastSkipRate', pct], ['Left within 10 s', 'leftWithin10sRate', pct], ['Watched to end', 'completionRate', pct], ['Liked', 'likeRate', pct],
        ['Not for me / hide / report', 'negativeRate', pct]
      ].map(([label, key, f2]) => `<tr><td>${esc(label)}</td><td class="num">${side(tr.last7, key, f2)}</td><td class="num">${side(tr.previous7, key, f2)}</td></tr>`) : [],
      'No reels watched yet.');
    table('#reelsInterests', [{ label: 'Interest' }, { label: 'Watch time', num: true }, { label: 'Reels', num: true }, { label: 'Watched to end', num: true }, { label: 'Swiped fast', num: true }, { label: 'Likes', num: true }],
      d.interests.map((i) => `<tr><td>${esc(i.title)}</td><td class="num">${dur(i.watchMs)}</td><td class="num">${fmt(i.events)}</td><td class="num">${pct(i.completionRate)}</td><td class="num">${pct(i.fastSkipRate)}</td><td class="num">${fmt(i.likes)}</td></tr>`),
      'No reels watched yet.');
    const p = d.picks;
    $('#reelsPicksNote').textContent = `${fmt(p.profiles)} people have a Reels profile · ${fmt(p.chose)} picked interests · ${fmt(p.choseNone)} cleared them all · ${fmt(p.neverChose)} never chose`;
    table('#reelsPicks', [{ label: 'Interest' }, { label: 'People', num: true }, { label: 'Of those who chose', num: true }],
      p.rows.map((r) => `<tr><td>${esc(r.title)}</td><td class="num">${fmt(r.people)}</td><td class="num">${pct(r.share)}</td></tr>`));
    const c = d.catalog;
    $('#reelsCatalog').innerHTML = [
      kpi('Active clips', fmt(c.active), `${fmt(c.hidden)} hidden${c.underReview ? ` · ${fmt(c.underReview)} under review` : ''}`),
      kpi('Served now', fmt(c.served), c.builtAt ? `catalog built ${ago(c.builtAt)}` : 'catalog not built yet'),
      kpi('Added last 7 days', fmt(c.addedLast7Days), `${fmt(c.activeAddedLast7Days)} still active`),
      kpi('On the map', fmt(c.located), `${fmt(c.notLocated)} not located · ${fmt(c.linkedToPlace)} linked to a place`),
      kpi('Median clip age', c.health && c.health.medianAgeDays != null ? `${fmt(c.health.medianAgeDays)}d` : '–', 'of the clips being served')
    ].join('');
    $('#reelsCatalogNote').textContent = d.catalogWarnings.length ? `⚠️ ${d.catalogWarnings.join(' ')}` : 'No catalog warnings.';
  }

  // Security tab: the watchdog's events (services/securityWatch)
  function renderSecurity(d) {
    $('#secKpis').innerHTML = [
      kpi('Events', fmt(d.total), `last ${d.days} day${d.days === 1 ? '' : 's'}`),
      kpi('Needing a look', fmt(d.urgent), d.urgent ? 'you were alerted for each' : 'none'),
      kpi('Kinds seen', fmt(d.kinds.length), d.total ? '' : 'all quiet')
    ].join('');
    table('#secKinds', [{ label: 'What' }, { label: 'Count', num: true }, { label: 'Mostly from' }],
      d.kinds.map((k) => `<tr><td><span class="pill ${k.urgent ? 'off' : 'unknown'}">${k.urgent ? 'look' : 'watch'}</span> <b>${esc(k.label)}</b><br><span class="muted">${esc(k.meaning)}</span></td><td class="num">${fmt(k.count)}</td><td>${k.top.map((t) => `${esc(t.source)} (${fmt(t.count)})`).join('<br>')}</td></tr>`),
      'Nothing suspicious was recorded.');
    table('#secRecent', ['When', 'What', 'Who', 'Request', 'Details'].map((label) => ({ label })),
      d.recent.map((e) => `<tr><td>${esc(new Date(e.at).toLocaleString())}</td><td>${esc(e.label)}${e.count > 1 ? ` × ${fmt(e.count)}` : ''}</td><td>${esc(e.who)}${e.ip && !String(e.who).includes(e.ip) ? `<br><span class="muted">${esc(e.ip)}</span>` : ''}</td><td>${esc(e.path || '')}</td><td>${esc(e.detail)}</td></tr>`),
      'No events.');
  }

  // Web visitors tab: our own tracker (public/t.js → services/webAnalytics)
  const dur = (ms) => {
    if (ms == null) return '–';
    const s = Math.round(ms / 1000);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
  };
  const pct = (x) => (x == null ? '–' : `${Math.round(x * 100)}%`);
  const table = (sel, head, rows, empty) => {
    $(sel).innerHTML = rows.length
      ? `<thead><tr>${head.map((h) => `<th${h.num ? ' class="num"' : ''}>${esc(h.label)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody>`
      : `<tbody><tr><td class="muted">${esc(empty || 'Nothing yet.')}</td></tr></tbody>`;
  };
  const tallyTable = (sel, key, rows, label) => table(sel,
    [{ label }, { label: 'Visits', num: true }, { label: 'Visitors', num: true }, { label: 'App Store', num: true }],
    rows.map((r) => `<tr><td>${esc(r[key])}</td><td class="num">${fmt(r.sessions)}</td><td class="num">${fmt(r.visitors)}</td><td class="num">${r.appStore ? fmt(r.appStore) : '<span class="muted">0</span>'}</td></tr>`));
  let webSessions = [];

  // Daily activity tab: one row per New York day, people next to Favvy
  // (FavCircles' own account, services/houseAccount.js)
  function renderDaily(d) {
    const t = d.week;
    const p = d.previousWeek;
    const vs = (field) => (p ? ` · ${fmt(p[field])} the week before` : '');
    const dayName = (key) => new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    $('#dailyKpis').innerHTML = [
      kpi('Feed rows from people', fmt(t.feedRows), `last 7 days · ${fmt(t.quietDays)} days with none${vs('feedRows')}`),
      kpi('Places saved', fmt(t.placesSaved), `by people${vs('placesSaved')}`),
      kpi('Check-ins', fmt(t.checkIns), `by people${vs('checkIns')}`),
      kpi('Moments', fmt(t.moments), `by people${vs('moments')}`),
      kpi('New people', fmt(t.newUsers), `signed up${vs('newUsers')}`),
      kpi('Favvy', fmt(t.favvySaves), d.favvy ? `saves · ${pct(t.favvyShare)} of feed rows · ${fmt(d.favvy.followers)} followers · ${d.favvy.on ? 'on' : 'OFF'}` : 'account not set up yet')
    ].join('');
    $('#dailyStamp').textContent = `Numbers as of ${new Date(d.loadedAt).toLocaleTimeString()} · days are New York days · the cards are the last 7 days · test accounts aren't counted · the table shows at least two weeks`;
    lineChart('chartDaily', d.rows.map((r) => short(r.day)), [
      { label: 'People', data: d.rows.map((r) => r.feedRows), borderColor: '#1E3A70', backgroundColor: 'rgba(30,58,112,.12)', fill: true },
      { label: 'Favvy', data: d.rows.map((r) => r.favvyFeedRows), borderColor: '#F2B84B' }
    ]);
    table('#dailyRows', [{ label: 'Day' }, { label: 'Active people', num: true }, { label: 'New people', num: true }, { label: 'Places saved', num: true },
      { label: 'Check-ins', num: true }, { label: 'Moments', num: true }, { label: 'Feed rows (people)', num: true }, { label: 'Feed rows (Favvy)', num: true }, { label: 'What Favvy did' }],
    d.rows.slice().reverse().map((r) => `<tr><td>${esc(dayName(r.day))}</td><td class="num">${fmt(r.activePeople)}</td><td class="num">${fmt(r.newUsers)}</td>
      <td class="num">${fmt(r.placesSaved)}</td><td class="num">${fmt(r.checkIns)}</td><td class="num">${fmt(r.moments)}</td>
      <td class="num">${r.feedRows ? fmt(r.feedRows) : '<span class="muted">0</span>'}</td><td class="num">${fmt(r.favvyFeedRows)}</td>
      <td style="white-space:normal;min-width:240px">${r.favvyDid ? esc(r.favvyDid) : (r.favvySaves ? `${fmt(r.favvySaves)} places copied in` : '<span class="muted">–</span>')}</td></tr>`));
  }

  function renderWeb(d) {
    const t = d.totals;
    $('#webKpis').innerHTML = [
      kpi('Visitors', fmt(t.visitors), `${fmt(t.newVisitors)} new · ${fmt(t.sessions)} visits`),
      kpi('Page views', fmt(t.views), `${t.pagesPerSession == null ? '–' : t.pagesPerSession} pages per visit`),
      kpi('Time per visit', dur(t.medianSessionMs), 'median, while the page was on screen'),
      kpi('Left right away', pct(t.bounceRate), 'one page, under 10 seconds'),
      kpi('Tapped App Store', fmt(t.appStoreVisitors), `${pct(t.appStoreRate)} of visitors · ${fmt(t.appStoreClicks)} taps`),
      kpi('Used the web app', fmt(t.webAppVisitors), 'my.favcircles.com')
    ].join('');
    $('#webStamp').textContent = `Numbers as of ${new Date(d.loadedAt).toLocaleTimeString()} · refreshed every 5 minutes · robots and our own ?fc_track=off browsers aren't counted${d.note ? ` · ${d.note}` : ''}`;
    lineChart('chartWeb', d.byDay.map((r) => short(r.day)), [
      { label: 'Visitors', data: d.byDay.map((r) => r.visitors), borderColor: '#4FD1C5', backgroundColor: 'rgba(79,209,197,.15)', fill: true },
      { label: 'Page views', data: d.byDay.map((r) => r.views), borderColor: '#1E3A70' },
      { label: 'App Store taps', data: d.byDay.map((r) => r.appStore), borderColor: '#F2B84B' }
    ]);
    tallyTable('#webSources', 'source', d.sources, 'Source');
    table('#webPages', [{ label: 'Page' }, { label: 'Views', num: true }, { label: 'Visitors', num: true }, { label: 'Landed here', num: true },
      { label: 'Time on page', num: true }, { label: 'Scrolled', num: true }, { label: 'App Store taps', num: true }],
    d.pages.map((p) => `<tr><td><a href="https://${esc(p.page)}" target="_blank" rel="noopener">${esc(p.page)}</a>${p.title ? `<div class="muted">${esc(p.title)}</div>` : ''}</td>
      <td class="num">${fmt(p.views)}</td><td class="num">${fmt(p.visitors)}</td><td class="num">${fmt(p.entries)}</td>
      <td class="num">${dur(p.medianMs)}</td><td class="num">${p.medianScroll == null ? '–' : `${p.medianScroll}%`}</td><td class="num">${fmt(p.appStore)}</td></tr>`),
    'No page views yet. Pages report once the tracker is live on them.');
    table('#webClicks', [{ label: 'Tapped' }, { label: 'Kind' }, { label: 'Taps', num: true }, { label: 'People', num: true }],
      d.clicks.map((c) => `<tr><td><b>${esc(c.label)}</b>${c.target ? `<div class="muted">${esc(c.target)}</div>` : ''}<div class="muted">on ${esc(c.pages.join(', '))}</div></td>
      <td><span class="pill ${c.kind === 'app_store' ? 'on' : 'unknown'}">${esc(c.kindLabel)}</span></td><td class="num">${fmt(c.clicks)}</td><td class="num">${fmt(c.visitors)}</td></tr>`));
    tallyTable('#webLandings', 'page', d.landings, 'First page');
    tallyTable('#webCampaigns', 'campaign', d.campaigns, 'Campaign');
    table('#webHosts', [{ label: 'Site' }, { label: 'Views', num: true }, { label: 'Visitors', num: true }],
      d.hosts.map((h) => `<tr><td>${esc(h.host)}</td><td class="num">${fmt(h.views)}</td><td class="num">${fmt(h.visitors)}</td></tr>`));
    tallyTable('#webPlaces', 'place', d.places, 'Where');
    tallyTable('#webDevices', 'device', d.devices, 'Device');
    table('#webSystems', [{ label: 'System' }, { label: 'Visits', num: true }],
      [...d.systems.map((r) => `<tr><td>${esc(r.os)}</td><td class="num">${fmt(r.sessions)}</td></tr>`),
        ...d.browsers.map((r) => `<tr><td class="muted">${esc(r.browser)}</td><td class="num">${fmt(r.sessions)}</td></tr>`)]);
    webSessions = d.recentSessions;
    table('#webSessions', [{ label: 'When' }, { label: 'From' }, { label: 'First page' }, { label: 'Pages', num: true }, { label: 'Time', num: true }, { label: 'Device' }, { label: 'Where' }, { label: '' }],
      webSessions.map((s, i) => `<tr class="web-session" data-i="${i}" style="cursor:pointer"><td>${ago(s.start)}${s.returning ? ' <span class="pill unknown">back again</span>' : ''}</td>
      <td>${esc(s.source)}${s.campaign ? `<div class="muted">${esc(s.campaign)}</div>` : ''}</td><td>${esc(s.landing)}</td>
      <td class="num">${fmt(s.views)}</td><td class="num">${dur(s.ms)}</td><td>${esc(s.device)} · ${esc(s.os)}<div class="muted">${esc(s.browser)}</div></td>
      <td>${esc(s.country || (s.tz || '').replace(/_/g, ' ') || '–')}</td><td>${s.appStore ? '<span class="pill on">App Store</span>' : ''}</td></tr>`));
  }
  $('#webSessions').addEventListener('click', (e) => {
    const tr = e.target.closest('tr.web-session');
    if (!tr) return;
    const next = tr.nextElementSibling;
    if (next && next.classList.contains('web-steps')) { next.remove(); return; }
    const s = webSessions[Number(tr.dataset.i)];
    if (!s) return;
    const steps = s.steps.map((st) => (st.t === 'view'
      ? `<li><b>Viewed</b> ${esc(st.page)}${st.title ? ` <span class="muted">· ${esc(st.title)}</span>` : ''} <span class="muted">· ${dur(st.ms)} · scrolled ${st.scroll}%</span></li>`
      : `<li>&nbsp;&nbsp;↳ <b>Tapped</b> ${esc(st.label || '(no words)')} <span class="muted">· ${esc(st.kind)}${st.href ? ` · ${esc(st.href.slice(0, 80))}` : ''}</span></li>`)).join('');
    tr.insertAdjacentHTML('afterend', `<tr class="web-steps"><td colspan="8"><ol style="margin:4px 0 8px;padding-left:18px;line-height:1.7">${steps}</ol>
      <div class="muted">Visitor ${esc(s.vid.slice(0, 8))} · ${esc(s.lang || '')} · ${new Date(s.start).toLocaleString()}</div></td></tr>`);
  });

  // Search tab: what people looked for and didn't find (services/search/searchReports)
  function renderSearch(d) {
    const t = d.totals;
    const share = (n) => (t.searches ? ` · ${Math.round((n / t.searches) * 100)}% of searches` : '');
    $('#searchKpis').innerHTML = [
      kpi('Searches', fmt(t.searches), `last ${d.days} days`),
      kpi('Found no places', fmt(t.noPlaces), share(t.noPlaces).replace(' · ', '')),
      kpi('Nothing tapped', fmt(t.nothingTapped), share(t.nothingTapped).replace(' · ', ''))
    ].join('');
    $('#searchStamp').textContent = `Since ${d.since} (New York days)${d.capped ? ' · capped at 5,000 rows' : ''} · counted when a search ends · test accounts and who searched are never kept`;
    const found = (q) => ['own', 'network', 'catalog', 'apple'].map((k) => `${k} ${fmt(q.found[k] || 0)}`).join(' · ');
    const row = (q, extra) => `<tr><td>${esc(q.query)}</td><td class="num">${fmt(q.searches)}</td><td class="num">${extra}</td><td class="muted">${esc(found(q))}${q.lastTappedName ? ` · last tapped: ${esc(q.lastTappedName)}` : ''}</td></tr>`;
    const head = (third) => [{ label: 'Typed' }, { label: 'Searches', num: true }, { label: third, num: true }, { label: 'Found' }];
    table('#searchNoResults', head('No places'), d.noResults.map((q) => row(q, fmt(q.noPlaces))), 'Every search found something.');
    table('#searchNotTapped', head('Nothing tapped'), d.notTapped.map((q) => row(q, fmt(q.nothingTapped))), 'Nothing yet.');
    table('#searchAppleOnly', head('Apple results'), d.appleOnly.map((q) => row(q, fmt(q.found.apple || 0))), 'Nothing yet.');
    table('#searchTop', head('Tapped', true), d.top.map((q) => row(q, fmt(q.searches - (q.nothingTapped || 0)))), 'No searches yet.');
  }

  function kpi(label, value, sub) {
    return `<div class="card kpi"><div class="label">${esc(label)}</div><div class="value">${value}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>`;
  }

  function lineChart(id, labels, sets, type = 'line') {
    if (charts[id]) charts[id].destroy();
    charts[id] = new Chart(document.getElementById(id), {
      type,
      data: { labels, datasets: sets.map((s) => ({ borderWidth: 2, pointRadius: 0, tension: .3, fill: type === 'line' && s.fill, ...s })) },
      options: {
        maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 11 } } } },
        scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8, font: { size: 11 } } }, y: { beginAtZero: true, ticks: { precision: 0, font: { size: 11 } }, grid: { color: '#EEF1F5' } } }
      }
    });
  }

  const short = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  function renderOverview(d) {
    const t = d.totals;
    $('#kpis').innerHTML = [
      kpi('People', fmt(t.users), `+${fmt(t.newUsers)} in this range`),
      kpi('Active today', fmt(t.dau), `${fmt(t.wau)} this week · ${fmt(t.mau)} this month`),
      kpi('Places saved', fmt(t.places), `+${fmt(t.newPlaces)} in this range`),
      kpi('Check-ins', fmt(t.checkIns), 'in this range'),
      kpi('Messages', fmt(t.messages), 'in this range'),
      kpi('New connections', fmt(t.newConnections), 'in this range')
    ].join('');
    $('#stamp').textContent = `Numbers as of ${new Date(d.loadedAt).toLocaleTimeString()} · refreshed every 10 minutes`;
    const s = d.series;
    lineChart('chartUsers', s.signups.map((r) => short(r.day)), [
      { label: 'Active people', data: s.active.map((r) => r.count), borderColor: '#4FD1C5', backgroundColor: 'rgba(79,209,197,.15)', fill: true },
      { label: 'New signups', data: s.signups.map((r) => r.count), borderColor: '#1E3A70' }
    ]);
    lineChart('chartActivity', s.places.map((r) => short(r.day)), [
      { label: 'Places saved', data: s.places.map((r) => r.count), backgroundColor: '#1E3A70' },
      { label: 'Check-ins', data: s.checkIns.map((r) => r.count), backgroundColor: '#4FD1C5' },
      { label: 'Messages', data: s.messages.map((r) => r.count), backgroundColor: '#F2B84B' }
    ], 'bar');
    const top = Math.max(1, d.funnel[0].count);
    $('#funnel').innerHTML = d.funnel.map((f) => `<div class="row"><div>${esc(f.step)}</div>
      <div class="track"><div class="fill" style="width:${(f.count / top) * 100}%"></div></div>
      <div class="n">${fmt(f.count)}</div></div>`).join('') + (d.funnel[0].count === 0 ? '<div class="muted">Nobody signed up in this range.</div>' : '');
    // First run in the app (2026-12-11)
    const fr = d.firstRun || { signedUp: 0, reported: 0, rows: [], stoppedAt: [] };
    const frTop = Math.max(1, fr.reported);
    $('#firstRun').innerHTML = `<p class="muted" style="margin:0 0 8px">${fmt(fr.reported)} of ${fmt(fr.signedUp)} new people reported their first run (older app builds don't).</p>` +
      fr.rows.map((f) => `<div class="row"><div>${esc(f.step)}</div>
      <div class="track"><div class="fill" style="width:${(f.count / frTop) * 100}%"></div></div>
      <div class="n">${fmt(f.count)}</div></div>`).join('');
    $('#firstRunStops').innerHTML = fr.stoppedAt.length
      ? `<table>${fr.stoppedAt.map((r) => `<tr><td>${esc(r.where)}</td><td class="num">${fmt(r.count)}</td></tr>`).join('')}</table>`
      : '<p class="muted">Nobody without places has reported a first run in this range.</p>';
    const maxW = Math.max(0, ...d.retention.map((r) => r.weeks.length));
    $('#retention').innerHTML = `<thead><tr><th>Signup week</th><th class="num">People</th>${Array.from({ length: maxW }, (_, i) => `<th>W${i}</th>`).join('')}</tr></thead><tbody>` +
      d.retention.map((r) => `<tr><td style="text-align:left">${short(r.week)}</td><td class="num">${r.size}</td>${Array.from({ length: maxW }, (_, i) => {
        const v = r.weeks[i];
        if (v == null) return '<td></td>';
        return `<td class="c" style="background:rgba(30,58,112,${0.15 + 0.85 * v / 100})">${v}%</td>`;
      }).join('')}</tr>`).join('') + '</tbody>';
  }

  function renderPeople() {
    const term = $('#q').value.trim().toLowerCase();
    const rows = peopleRows
      .filter((r) => !term || r.name.toLowerCase().includes(term) || r.email.toLowerCase().includes(term))
      .sort((a, b) => { const x = a[sortKey] ?? ''; const y = b[sortKey] ?? ''; return (x < y ? -1 : x > y ? 1 : 0) * sortDir; });
    $('#peopleCount').textContent = `${rows.length} of ${peopleRows.length} people`;
    $('#people tbody').innerHTML = rows.map((r) => `<tr data-id="${esc(r.id)}">
      <td>${r.photo ? `<img class="avatar" src="${esc(r.photo)}" alt="" loading="lazy">` : '<span class="avatar" style="display:inline-block"></span>'}<b>${esc(r.name || '(no name)')}</b>${r.admin ? ' <span class="pill unknown">admin</span>' : ''}<div class="muted" style="margin-left:34px;margin-top:-4px">${esc(r.email)}</div></td>
      <td>${date(r.createdAt)}</td><td>${ago(r.lastSeen)}</td>
      <td class="num">${fmt(r.places)}</td><td class="num">${fmt(r.circles)}</td><td class="num">${fmt(r.connections)}</td><td class="num">${fmt(r.followers)}</td>
      <td><span class="pill ${r.push}">${{ on: 'On', off: 'Off', unknown: 'Unknown', no_token: 'No token' }[r.push]}</span></td>
      <td><span class="pill plan-${r.plan}">${r.plan}</span></td>
      <td>${r.emailStatus === 'ok' ? '<span class="muted">OK</span>' : `<span class="pill off">${esc(r.emailStatus)}</span>`}</td></tr>`).join('');
  }
  $('#q').addEventListener('input', renderPeople);
  document.querySelectorAll('#people th').forEach((th) => th.addEventListener('click', () => {
    const k = th.dataset.sort;
    sortDir = sortKey === k ? -sortDir : (['name', 'push', 'plan', 'emailStatus'].includes(k) ? 1 : -1);
    sortKey = k;
    renderPeople();
  }));
  $('#people tbody').addEventListener('click', (e) => {
    const tr = e.target.closest('tr');
    if (tr) openPerson(tr.dataset.id);
  });
  // A person's name anywhere else (the recent email clicks) opens the same drawer
  document.addEventListener('click', (e) => {
    const link = e.target.closest('a.person-link');
    if (!link) return;
    e.preventDefault();
    openPerson(link.dataset.id);
  });
  async function openPerson(id) {
    const tr = { dataset: { id } };
    const drawer = $('#drawer');
    drawer.innerHTML = '<p class="muted">Loading…</p>';
    drawer.classList.remove('hidden');
    try {
      const p = await api(`/admin/dashboard/people/${encodeURIComponent(tr.dataset.id)}`);
      drawer.innerHTML = `<button class="close" id="closeDrawer">Close</button>
        <div style="display:flex;gap:12px;align-items:center;margin-top:6px">
          ${p.photo ? `<img src="${esc(p.photo)}" alt="" style="width:54px;height:54px;border-radius:50%;object-fit:cover">` : ''}
          <div><div style="font-size:18px;font-weight:800">${esc(p.name)}</div><div class="muted">${esc(p.email)}</div>
          <div class="muted">Joined ${date(p.createdAt)} · last seen ${ago(p.lastSeen)}</div></div></div>
        <div class="facts">
          <div><b>${fmt(p.places)}</b>places</div><div><b>${fmt(p.circles)}</b>circles</div><div><b>${fmt(p.connections)}</b>connections</div>
          <div><b>${fmt(p.followers)}</b>followers</div><div><b>${fmt(p.checkIns)}</b>check-ins</div><div><b>${fmt(p.messagesSent)}</b>messages sent</div>
        </div>
        <p><span class="pill ${p.push}">Push: ${{ on: 'On', off: 'Off', unknown: 'Unknown', no_token: 'No token' }[p.push]}</span>
          <span class="pill plan-${p.plan}">${p.plan}</span> ${p.onboarded ? '<span class="pill on">Onboarded</span>' : '<span class="pill no_token">Not onboarded</span>'}
          ${p.emailStatus !== 'ok' ? `<span class="pill off">${esc(p.emailStatus)}</span>` : ''}</p>
        <h2 style="margin-top:18px">First run in the app</h2>
        ${p.firstRun && p.firstRun.last ? `<p class="muted" style="margin:4px 0 8px">Last: <b>${esc(p.firstRun.last.title)}</b> · ${esc(p.firstRun.last.action)} · ${ago(p.firstRun.last.at)}</p>` : ''}
        ${p.firstRun && p.firstRun.steps.length ? `<table>${p.firstRun.steps.map((s) => `<tr><td>${esc(s.title)}</td><td class="num">shown ${fmt(s.shown)}</td><td>${esc(s.taps.join(', ') || '—')}</td></tr>`).join('')}</table>`
    : '<p class="muted">Nothing reported (signed up before the app reported its first run, or in the App Clip).</p>'}
        ${p.firstPlaceNudge && p.firstPlaceNudge.sentAt ? `<p class="muted">"Your first place" email sent ${ago(p.firstPlaceNudge.sentAt)}</p>` : ''}
        <h2 style="margin-top:18px">Home tour ${p.tour.completed ? '<span class="pill on">Finished</span>' : '<span class="pill no_token">Not finished</span>'}</h2>
        ${p.tour.last ? `<p class="muted" style="margin:4px 0 8px">Stopped at <b>${esc(p.tour.last.title)}</b> · tapped ${esc(p.tour.last.action)} · ${ago(p.tour.last.at)}</p>` : ''}
        ${p.tour.steps.length ? `<table>${p.tour.steps.map((s) => `<tr><td>${esc(s.title)}</td><td class="num">shown ${fmt(s.shown)}</td><td>${esc(s.taps.join(', ') || '—')}</td></tr>`).join('')}</table>`
    : '<p class="muted">No bubble reported yet (older app builds don\'t report).</p>'}
        <h2 style="margin-top:18px">Email</h2>
        ${p.email.length ? `<table>${p.email.map((e) => `<tr><td>${esc(e.kind.replace(/_/g, ' '))}</td><td class="num">${e.clicks ? `<b>${fmt(e.clicks)} click${e.clicks === 1 ? '' : 's'}</b> · ${ago(e.lastClickAt)}` : 'no clicks'}</td><td class="num muted">${e.opens ? `${fmt(e.opens)} open${e.opens === 1 ? '' : 's'}` : ''}</td></tr>`).join('')}</table>`
    : '<p class="muted">No clicks or opens recorded (tracking started 2026-11-12).</p>'}
        <h2 style="margin-top:18px">Friend coin</h2>
        <div id="coinBox"><p class="muted">Loading…</p></div>
        <h2 style="margin-top:18px">Recent activity</h2>
        <ul class="feed">${p.recent.length ? p.recent.map((a) => `<li><b>${esc(a.type.replace(/_/g, ' '))}</b>${a.target ? ` · ${esc(a.target)}` : ''}<div class="muted">${ago(a.at)}</div></li>`).join('') : '<li class="muted">No public activity yet.</li>'}</ul>
        <p class="muted" style="margin-top:14px;font-size:12px">Message text, comments and private check-ins are never shown here. Views are logged.</p>`;
      $('#closeDrawer').addEventListener('click', () => drawer.classList.add('hidden'));
      renderCoins(id, p.name);
    } catch (err) {
      drawer.innerHTML = `<button class="close" id="closeDrawer">Close</button><p class="err">${esc(err.message)}</p>`;
      $('#closeDrawer').addEventListener('click', () => drawer.classList.add('hidden'));
    }
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#drawer').classList.add('hidden'); });

  // Friend coins (Wes, 2026-12-05): a printed coin whose QR + NFC open the App
  // Clip, connect the scanner to this person and tour their profile, places and map.
  async function renderCoins(userId, personName) {
    const box = $('#coinBox');
    if (!box) return;
    try {
      const { coins } = await api(`/admin/dashboard/friend-coins?userId=${encodeURIComponent(userId)}`);
      box.innerHTML = (coins.length ? `<table>${coins.map((c) => `<tr>
          <td><b>Coin ${esc(c.code)}</b><div class="muted" style="word-break:break-all">${esc(c.url)}</div>
          <div class="muted" style="font-size:12px">Print: <code>Marketing/mascot/coin-print/make-coin.sh ${esc(c.code)}</code> · write the link to the NFC sticker</div></td>
          <td class="num">${fmt(c.scans)} scan${c.scans === 1 ? '' : 's'}<div class="muted">${date(c.createdAt)}</div></td>
          <td><button class="coin-toggle" data-code="${esc(c.code)}" data-active="${c.active ? '1' : ''}">${c.active ? 'Switch off (lost)' : 'Switch on'}</button>
          ${c.active ? '' : '<div class="muted" style="font-size:12px">Off: a scan only sends a request</div>'}</td></tr>`).join('')}</table>`
        : '<p class="muted">No coin yet. A coin opens the App Clip: the friend signs up, connects with this person and sees their profile, places and map.</p>') +
        `<p style="margin-top:8px"><button id="makeCoin">Make a coin</button> <span class="muted">Every coin is the same compass coin; only its code and NFC chip are this person's.</span></p>`;
      $('#makeCoin').addEventListener('click', async () => {
        $('#makeCoin').disabled = true;
        try { await apiPost('/admin/dashboard/friend-coins', { userId }); } catch (err) { alert(err.message); }
        renderCoins(userId, personName);
      });
      box.querySelectorAll('.coin-toggle').forEach((b) => b.addEventListener('click', async () => {
        try { await apiPost(`/admin/dashboard/friend-coins/${encodeURIComponent(b.dataset.code)}/active`, { active: !b.dataset.active }); } catch (err) { alert(err.message); }
        renderCoins(userId, personName);
      }));
    } catch (err) {
      box.innerHTML = `<p class="err">${esc(err.message)}</p>`;
    }
  }

  const statusList = (obj) => {
    const entries = Object.entries(obj || {}).sort((a, b) => b[1] - a[1]);
    return entries.length ? `<table>${entries.map(([k, v]) => `<tr><td>${esc(k.replace(/_/g, ' '))}</td><td class="num">${fmt(v)}</td></tr>`).join('')}</table>` : '<p class="muted">None yet.</p>';
  };

  function renderMoney(d) {
    const p = d.postcards;
    $('#moneyKpis').innerHTML = [
      kpi('Postcard sales', money(p.netCents), `${fmt(p.count)} orders · ${money(p.refundedCents)} refunded`),
      kpi('Fridge Mail', fmt(d.fridgeMail.activeSubscriptions), `active subscriptions · ${fmt(d.fridgeMail.cardsMailed)} cards mailed`),
      kpi('OpenTable taps', fmt(d.opentable.taps), `${fmt(d.opentable.matched)} went to the exact restaurant`),
      kpi('Store rewards', fmt(d.storeRewards.visits), `visits · ${fmt(d.storeRewards.redemptions)} redemptions · ${fmt(d.storeRewards.stores)} stores`)
    ].join('');
    $('#postcardMonths').innerHTML = '<thead><tr><th>Month</th><th class="num">Orders</th><th class="num">Gross</th><th class="num">Refunded</th><th class="num">Net</th></tr></thead><tbody>' +
      (p.byMonth.length ? p.byMonth.map((r) => `<tr><td>${esc(r.month)}</td><td class="num">${r.orders}</td><td class="num">${money(r.grossCents)}</td><td class="num">${money(r.refundedCents)}</td><td class="num">${money(r.grossCents - r.refundedCents)}</td></tr>`).join('')
        : '<tr><td colspan="5" class="muted">No paid postcards yet.</td></tr>') + '</tbody>';
    lineChart('chartOT', d.opentable.byDay.map((r) => short(r.day)), [{ label: 'Reservation taps', data: d.opentable.byDay.map((r) => r.count), backgroundColor: '#DA3743' }], 'bar');
    $('#subs').innerHTML = `<h2 class="muted" style="font-size:12px">Premium (in-app)</h2>${statusList(d.subscriptions.premium)}<h2 class="muted" style="font-size:12px;margin-top:12px">Business (store owners)</h2>${statusList(d.subscriptions.business)}`;
    const c = d.favCoins;
    $('#coins').innerHTML = `<table>
      <tr><td>Pending (clearing)</td><td class="num">${fmt(c.pending)}</td></tr>
      <tr><td>Confirmed (in banks)</td><td class="num">${fmt(c.confirmed)}</td></tr>
      <tr><td>Being claimed</td><td class="num">${fmt(c.claimed)}</td></tr>
      <tr><td>Paid out on-chain</td><td class="num">${fmt(c.settled)}</td></tr>
      <tr><td>Reversed</td><td class="num">${fmt(c.reversed)}</td></tr></table>`;
  }

  // Email engagement: what people did with the emails we sent (clicks are the signal)
  function renderEmailEngagement(d) {
    const rate = (r) => (r.clickRate == null ? '–' : `${Math.round(r.clickRate * 100)}%`);
    const label = (k) => k.replace(/_/g, ' ');
    $('#eeRange').textContent = `(last ${d.days} days, since ${short(d.from)})`;
    $('#eeKpis').innerHTML = [
      kpi('Emails sent', fmt(d.totals.sent), 'delivered, all kinds'),
      kpi('People who clicked', fmt(d.totals.clickers), d.totals.sent ? `${Math.round((d.totals.clickers / d.totals.sent) * 100)}% of emails sent` : ''),
      kpi('Clicks', fmt(d.totals.clicks), 'taps on a link or button'),
      kpi('Opens', fmt(d.totals.opens), 'may be automatic')
    ].join('');
    $('#eeKinds').innerHTML = '<thead><tr><th>Kind</th><th class="num">Sent</th><th class="num">People clicked</th><th class="num">Click rate</th><th class="num">Clicks</th><th class="num">Opens</th></tr></thead><tbody>' +
      (d.kinds.length ? d.kinds.map((r) => `<tr><td>${esc(label(r.kind))}</td><td class="num">${fmt(r.sent)}</td><td class="num">${fmt(r.clickers)}</td><td class="num">${rate(r)}</td><td class="num">${fmt(r.clicks)}</td><td class="num muted">${fmt(r.opens)}</td></tr>`).join('')
        : '<tr><td colspan="6" class="muted">Nothing yet. Tracking started 2026-11-12.</td></tr>') + '</tbody>';
    lineChart('chartEngagement', d.byDay.map((r) => short(r.day)), [
      { label: 'Clicks', data: d.byDay.map((r) => r.clicks), borderColor: '#3478F6', backgroundColor: '#3478F6' },
      { label: 'Opens (maybe automatic)', data: d.byDay.map((r) => r.opens), borderColor: '#A0AEC0', backgroundColor: '#A0AEC0' }
    ], 'bar');
    $('#eeClicks').innerHTML = '<thead><tr><th>When</th><th>Who</th><th>Email</th><th>Went to</th></tr></thead><tbody>' +
      (d.recentClicks.length ? d.recentClicks.map((c) => `<tr><td>${ago(c.at)}</td><td>${c.uid ? `<a href="#" class="person-link" data-id="${esc(c.uid)}">${esc(c.name || c.email)}</a>` : esc(c.email)}</td><td>${esc(label(c.kind))}</td><td style="white-space:normal;word-break:break-all"><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.url.replace(/^https?:\/\//, '').slice(0, 90))}</a></td></tr>`).join('')
        : '<tr><td colspan="4" class="muted">No clicks yet.</td></tr>') + '</tbody>';
  }

  // Email delivery: are both mail routes up right now, and what happened today
  function renderEmailHealth(d) {
    const route = (name, r, role) => {
      const state = !r.configured ? ['unknown', 'Not set up'] : r.ok ? ['on', 'Working'] : ['off', 'Failing'];
      return `<div class="kpi"><div class="label">${esc(name)}</div>
        <div style="margin:6px 0"><span class="pill ${state[0]}">${state[1]}</span>
        ${r.configured && r.ok ? `<span class="muted"> · answered in ${fmt(r.ms)} ms</span>` : ''}</div>
        <div class="sub">${esc(r.host || '')}${r.host ? ' · ' : ''}${esc(role)}</div>
        ${r.error ? `<div class="sub" style="color:#B83232;white-space:normal">${esc(r.error)}</div>` : ''}</div>`;
    };
    $('#ehChecked').textContent = `checked ${new Date(d.status.checkedAt).toLocaleTimeString()}`;
    const main = d.status.primary.name || 'Main mail route';
    const backup = d.status.fallback.name || 'Backup';
    $('#ehRoutes').innerHTML = route(`Main: ${main}`, d.status.primary, 'sends every email') +
      route(`Backup: ${backup}`, d.status.fallback, 'takes over when the main route refuses or is down');
    const t = d.today || {};
    const week = d.byDay.slice(-7).reduce((a, r) => ({ sent: a.sent + r.primarySent + r.fallbackSent, failed: a.failed + r.failed }), { sent: 0, failed: 0 });
    $('#ehKpis').innerHTML = [
      kpi('Sent today', fmt((t.primarySent || 0) + (t.fallbackSent || 0)), `${fmt(week.sent)} in the last 7 days`),
      kpi(`Via ${backup} backup`, fmt(t.fallbackSent || 0), (t.fallbackSent ? 'main route refused these' : 'main route handled everything')),
      kpi('Failed today', fmt(t.failed || 0), `${fmt(week.failed)} in the last 7 days`),
      kpi('Skipped', fmt(t.suppressed || 0), 'bounced addresses, on purpose')
    ].join('');
    lineChart('chartEmail', d.byDay.map((r) => short(r.day)), [
      { label: 'Main route', data: d.byDay.map((r) => r.primarySent), backgroundColor: '#3478F6', stack: 's' },
      { label: 'Backup', data: d.byDay.map((r) => r.fallbackSent), backgroundColor: '#F2A93B', stack: 's' },
      { label: 'Failed', data: d.byDay.map((r) => r.failed), backgroundColor: '#D64545', stack: 's' }
    ], 'bar');
    const problems = [...d.recentFailures.map((p) => ({ ...p, kind: 'Failed' })), ...d.recentFallbacks.map((p) => ({ ...p, kind: 'Sent by backup' }))]
      .sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 20);
    $('#ehProblems').innerHTML = '<thead><tr><th>When</th><th>What</th><th>To</th><th>Error</th></tr></thead><tbody>' +
      (problems.length ? problems.map((p) => `<tr><td>${esc(new Date(p.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</td>
        <td><span class="pill ${p.kind === 'Failed' ? 'off' : 'no_token'}">${p.kind}</span></td><td>${esc(p.to)}</td>
        <td style="white-space:normal">${esc(p.subject ? p.subject + ' — ' : '')}${esc(p.error)}</td></tr>`).join('')
        : '<tr><td colspan="4" class="muted">No delivery problems in the last 14 days.</td></tr>') + '</tbody>';
  }

  async function apiPost(path, body) {
    const res = await fetch(API + path, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const b = await res.json().catch(() => ({}));
    if (res.status === 401) { signOut(); throw new Error('Your session ended. Sign in again.'); }
    if (!res.ok || b.success === false) throw new Error(b.message || `Request failed (${res.status})`);
    return b;
  }

  // Instagram: the queue the daily job posts from (services/instagramPublisher.js)
  function renderInstagram(d) {
    const by = (s) => d.posts.filter((p) => p.status === s).length;
    $('#igKpis').innerHTML = [
      kpi('Instagram', d.connected ? '<span class="pill on">Connected</span>' : '<span class="pill off">Not connected</span>',
        d.tokenExpiresAt ? `login renews weekly · good until ${date(d.tokenExpiresAt)}` : 'login renews weekly'),
      kpi('Posted', fmt(by('posted'))),
      kpi('Waiting (approved)', fmt(by('approved')), by('approved') ? `about ${by('approved')} days of posts` : 'queue empty'),
      kpi('Paused or failed', fmt(by('paused') + by('failed')))
    ].join('');
    const pill = { posted: 'on', approved: 'unknown', paused: 'no_token', failed: 'off', publishing: 'unknown' };
    $('#igPosts').innerHTML = d.posts.map((p) => `<div class="ig-post card">
        <img src="${esc(p.imageUrl)}" alt="" loading="lazy">
        <div class="row"><b>${esc(p.order + 1)}. ${esc(p.headline)}</b></div>
        <div class="row"><span class="pill ${pill[p.status] || 'unknown'}">${esc(p.status)}</span>
          ${p.postedAt ? `<span class="muted">${esc(ago(p.postedAt))}</span>` : ''}
          ${p.permalink ? `<a href="${esc(p.permalink)}" target="_blank" rel="noopener">View</a>` : ''}
          ${p.status === 'approved' ? `<button class="ghost" data-ig="${esc(p.id)}" data-status="paused">Pause</button>` : ''}
          ${p.status === 'paused' || p.status === 'failed' ? `<button class="ghost" data-ig="${esc(p.id)}" data-status="approved">${p.status === 'failed' ? 'Retry' : 'Approve'}</button>` : ''}
        </div>
        ${p.error ? `<div class="sub" style="color:#B83232;white-space:normal">${esc(p.error)}</div>` : ''}
        <details><summary>Caption</summary>${esc(p.caption)}</details>
      </div>`).join('') || '<p class="muted">No posts in the queue.</p>';
    document.querySelectorAll('[data-ig]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try { await apiPost(`/admin/dashboard/instagram/${encodeURIComponent(b.dataset.ig)}/status`, { status: b.dataset.status }); load(); }
      catch (err) { $('#igMsg').textContent = err.message; b.disabled = false; }
    }));
  }

  // Places nobody's map knows (services/placeApproval): approve → public,
  // reject → stays private to the people who saved it. Dropped pins
  // (review: true) are already live: Looks good clears them, Hide rejects.
  function renderApprovals(d) {
    const rows = d.places || [];
    $('#apMsg').textContent = rows.length ? `${rows.length} waiting` : '';
    $('#approvals').innerHTML = rows.length ? `<tr><th>Place</th><th>Saved by</th><th>Waiting</th><th></th></tr>` + rows.map((p) => `<tr>
        <td>${p.photo ? `<img src="${esc(p.photo)}" alt="" loading="lazy" style="width:48px;height:48px;object-fit:cover;border-radius:6px;vertical-align:middle;margin-right:8px">` : ''}<b>${esc(p.name)}</b>
          <div class="sub muted">${esc(p.address)} · ${esc(p.category)}${p.mapUrl ? ` · <a href="${esc(p.mapUrl)}" target="_blank" rel="noopener">Map</a>` : ''}</div></td>
        <td>${esc(p.savedBy.join(', ') || '—')}${p.saves > 1 ? ` <span class="muted">(${p.saves} saves)</span>` : ''}</td>
        <td class="muted">${p.pendingSince ? esc(ago(p.pendingSince)) : ''}</td>
        <td style="white-space:nowrap">${p.review ? '<span class="muted">Dropped pin · live</span> ' : ''}<button data-ap="${esc(p.id)}" data-decision="approve">${p.review ? 'Looks good' : 'Approve'}</button>
          <button class="ghost" data-ap="${esc(p.id)}" data-decision="reject">${p.review ? 'Hide' : 'Reject'}</button></td>
      </tr>`).join('') : '<tr><td class="muted">Nothing waiting.</td></tr>';
    document.querySelectorAll('[data-ap]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try { await apiPost(`/admin/dashboard/place-approvals/${encodeURIComponent(b.dataset.ap)}`, { decision: b.dataset.decision }); load(); }
      catch (err) { $('#apMsg').textContent = err.message; b.disabled = false; }
    }));
  }

  // Online stores to approve, domains to register, feature requests (Wes, 2026-12-16)
  function renderRequests(d) {
    const pending = (d.onlineStores && d.onlineStores.pending) || [];
    const approved = (d.onlineStores && d.onlineStores.approved) || [];
    $('#osMsg').textContent = `${pending.length} waiting · ${approved.length} approved (${approved.filter((s) => s.paid).length} paying)`;
    const storeRow = (s, waiting) => `<tr>
        <td><b>${esc(s.name)}</b> <span class="muted">${esc(s.category || '')}</span>
          <div class="sub muted">${esc(s.about || '')}</div>
          <div class="sub">${s.previewUrl ? `<a href="${esc(s.previewUrl)}" target="_blank" rel="noopener">Open its site</a>` : ''}${s.website ? ` · <a href="${esc(s.website)}" target="_blank" rel="noopener">their own site</a>` : ''}</div></td>
        <td>${esc((s.owner && (s.owner.name || s.owner.email)) || '—')}<div class="sub muted">${esc(s.contactEmail || '')}${s.phone ? ` · ${esc(s.phone)}` : ''}</div></td>
        <td class="muted">${s.requestedAt ? esc(ago(s.requestedAt)) : ''}</td>
        <td style="white-space:nowrap">${waiting
    ? `<button data-os="${esc(s.venueId)}" data-decision="approve">Approve</button> <button class="ghost" data-os="${esc(s.venueId)}" data-decision="decline">Decline</button>`
    : `<span class="muted">${s.paid ? (s.ownDomain ? `Live on ${esc(s.ownDomain)}` : 'Paying · live') : 'Approved · preview'}</span> <button class="ghost" data-os="${esc(s.venueId)}" data-decision="decline">Take down</button>`}</td>
      </tr>`;
    $('#onlineStores').innerHTML = pending.length || approved.length
      ? '<tr><th>Store</th><th>Owner</th><th>Asked</th><th></th></tr>' + pending.map((s) => storeRow(s, true)).join('') + approved.map((s) => storeRow(s, false)).join('')
      : '<tr><td class="muted">None yet.</td></tr>';
    document.querySelectorAll('[data-os]').forEach((b) => b.addEventListener('click', async () => {
      const decline = b.dataset.decision === 'decline';
      const reason = decline ? prompt('Why? (the owner is emailed this; leave empty to say nothing more)') : null;
      if (decline && reason === null) return;
      b.disabled = true;
      try { await apiPost(`/admin/dashboard/requests/online-stores/${encodeURIComponent(b.dataset.os)}`, { decision: b.dataset.decision, reason }); load(); }
      catch (err) { $('#osMsg').textContent = err.message; b.disabled = false; }
    }));

    const domains = d.domainRequests || [];
    const open = domains.filter((r) => r.status === 'requested' || r.status === 'registered');
    $('#drMsg').textContent = `${open.length} to do`;
    $('#domainRequests').innerHTML = domains.length ? '<tr><th>Domain</th><th>Store</th><th>Asked</th><th>Status</th><th></th></tr>' + domains.map((r) => `<tr>
        <td><b>${esc(r.domain)}</b><div class="sub muted">${r.available === true ? 'looked available' : 'could not check'}${r.note ? ` · ${esc(r.note)}` : ''}</div></td>
        <td>${esc(r.venueName || r.venueId)}<div class="sub muted">${esc(r.email || '')}${r.slug ? ` · ${esc(r.slug)}` : ''}</div></td>
        <td class="muted">${esc(ago(r.createdAt))}</td>
        <td>${esc(r.status)}${r.adminNote ? `<div class="sub muted">${esc(r.adminNote)}</div>` : ''}</td>
        <td style="white-space:nowrap">${r.status === 'requested' ? `<button data-dr="${esc(r.id)}" data-status="registered">Registered</button> ` : ''}${r.status === 'requested' || r.status === 'registered' ? `<button data-dr="${esc(r.id)}" data-status="live">Live (emails owner)</button> <button class="ghost" data-dr="${esc(r.id)}" data-status="declined">Decline</button>` : ''}</td>
      </tr>`).join('') : '<tr><td class="muted">None yet.</td></tr>';
    document.querySelectorAll('[data-dr]').forEach((b) => b.addEventListener('click', async () => {
      const note = b.dataset.status === 'declined' ? prompt('What to tell the owner?') : null;
      if (b.dataset.status === 'declined' && note === null) return;
      b.disabled = true;
      try { await apiPost(`/admin/dashboard/requests/domains/${encodeURIComponent(b.dataset.dr)}`, { status: b.dataset.status, note }); load(); }
      catch (err) { $('#drMsg').textContent = err.message; b.disabled = false; }
    }));

    const features = d.featureRequests || [];
    $('#frMsg').textContent = `${features.filter((r) => r.status === 'new').length} new · ${features.length} in all`;
    $('#featureRequests').innerHTML = features.length ? '<tr><th>They asked for</th><th>Who</th><th>When</th><th>Status</th><th></th></tr>' + features.map((r) => `<tr>
        <td>${esc(r.text)}${r.goal ? `<div class="sub muted">Doing: ${esc(r.goal)}</div>` : ''}</td>
        <td>${esc(r.displayName || '—')}<div class="sub muted">${esc(r.email || '')}${r.assistant ? ` · via ${esc(r.assistant)}` : ''}</div></td>
        <td class="muted">${esc(ago(r.createdAt))}</td>
        <td>${esc(r.status)}${r.followedUpAt ? '<div class="sub muted">followed up</div>' : ''}${r.note ? `<div class="sub muted">${esc(r.note)}</div>` : ''}</td>
        <td style="white-space:nowrap"><button class="ghost" data-fr="${esc(r.id)}" data-status="planned">Planned</button> <button data-fr="${esc(r.id)}" data-status="built">Built (email them)</button> <button class="ghost" data-fr="${esc(r.id)}" data-status="declined">Not doing</button></td>
      </tr>`).join('') : '<tr><td class="muted">None yet.</td></tr>';
    document.querySelectorAll('[data-fr]').forEach((b) => b.addEventListener('click', async () => {
      const built = b.dataset.status === 'built';
      const note = built ? prompt('What to email them (for example: “You can now do this: ask your assistant to …”)') : (b.dataset.status === 'declined' ? prompt('A note for yourself (not sent)') : null);
      if (built && !note) return;
      b.disabled = true;
      try { await apiPost(`/admin/dashboard/requests/features/${encodeURIComponent(b.dataset.fr)}`, { status: b.dataset.status, note, tellThem: built }); load(); }
      catch (err) { $('#frMsg').textContent = err.message; b.disabled = false; }
    }));
  }

  $('#igPostNow').addEventListener('click', async () => {
    const b = $('#igPostNow');
    if (!confirm('Post the next approved card to @favcircles now?')) return;
    b.disabled = true;
    $('#igMsg').textContent = 'Posting… this takes up to a minute';
    try {
      const r = await apiPost('/admin/dashboard/instagram/post-now');
      $('#igMsg').innerHTML = r.permalink ? `Posted · <a href="${esc(r.permalink)}" target="_blank" rel="noopener">view it</a>` : 'Posted';
      load();
    } catch (err) { $('#igMsg').textContent = err.message; }
    finally { b.disabled = false; }
  });

  function renderMessaging(d) {
    const p = d.push || {};
    const total = Object.values(p).reduce((a, b) => a + b, 0) || 1;
    const pct = (n) => `${Math.round(((n || 0) / total) * 100)}%`;
    $('#pushKpis').innerHTML = [
      kpi('Push on', fmt(p.on || 0), `${pct(p.on)} of people`),
      kpi('Push off', fmt(p.off || 0), `${pct(p.off)} · emailed instead`),
      kpi('No push token', fmt(p.no_token || 0), `${pct(p.no_token)} · emailed instead`),
      kpi('Not reported yet', fmt(p.unknown || 0), 'on an older app build'),
      kpi('Fallback emails', fmt(d.fallback.sent), `${fmt(d.fallback.queued)} held for the evening round-up`)
    ].join('');
    lineChart('chartFallback', d.fallback.byDay.map((r) => short(r.day)), [{ label: 'Emails sent', data: d.fallback.byDay.map((r) => r.count), backgroundColor: '#3478F6' }], 'bar');
    $('#campaigns').innerHTML = statusList(d.campaigns);
    $('#unsubs').innerHTML = statusList(d.unsubscribes);
    $('#suppressions').innerHTML = '<thead><tr><th>Address</th><th>Why</th><th>When</th></tr></thead><tbody>' +
      (d.suppressions.length ? d.suppressions.map((s) => `<tr><td>${esc(s.email)}</td><td style="white-space:normal">${esc(s.reason)}</td><td>${date(s.at)}</td></tr>`).join('')
        : '<tr><td colspan="3" class="muted">No bounced addresses.</td></tr>') + '</tbody>';
  }

  // Opened from the app: /admin#handoff=<one-time code>. Trade it for a
  // token, then drop it from the address bar and history.
  const handoffMatch = location.hash.match(/handoff=([A-Za-z0-9_-]+)/);
  if (handoffMatch) {
    history.replaceState(null, '', location.pathname);
    show('login');
    $('#loginErr').textContent = '';
    $('#signInBtn').innerHTML = '<span class="spinner" aria-hidden="true"></span>Signing you in…';
    fetch(`${API}/admin/dashboard/handoff/redeem`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: handoffMatch[1] })
    }).then((r) => r.json().then((b) => ({ ok: r.ok, b }))).then(({ ok, b }) => {
      $('#signInBtn').textContent = 'Sign in';
      if (!ok || !b.token) { $('#loginErr').textContent = b.message || 'Could not sign you in. Open the dashboard from the app again.'; return; }
      token = b.token;
      try { sessionStorage.setItem(TOKEN_KEY, token); } catch (e) {}
      show('app');
      load();
    }).catch(() => { $('#signInBtn').textContent = 'Sign in'; $('#loginErr').textContent = 'Could not reach the server.'; });
    return;
  }

  // /admin#people (or #money, #messaging) opens that tab
  const fromHash = location.hash.slice(1);
  if (TABS.includes(fromHash)) {
    tab = fromHash;
    document.querySelectorAll('nav button').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.tab === tab)));
    TABS.forEach((t) => $(`#tab-${t}`).classList.toggle('hidden', t !== tab));
  }

  if (token) {
    api('/admin/dashboard/me').then(() => { show('app'); load(); }).catch(() => {});
  } else {
    show('login');
  }
})();
