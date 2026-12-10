// A store's own domain for its website (services/storeSiteDomains; Wes,
// 2026-12-10). Admin only.
//
//   node scripts/store-domain.js add <slug> <domain> [--alias]
//       ties the domain to the store, registers it with Cloudflare (which
//       issues its certificate), and prints the DNS record for the owner.
//       --alias = this domain only redirects to the store's main domain.
//   node scripts/store-domain.js status <domain>
//       where Cloudflare is with the certificate, and whether the domain answers.
//   node scripts/store-domain.js live <domain>
//       the store's links, canonical address and sitemap move to the domain.
//       Refused until the domain answers with the store's page (--force skips the check).
//   node scripts/store-domain.js remove <domain>
//   node scripts/store-domain.js list [slug]
//
// Cloudflare: CLOUDFLARE_API_TOKEN needs "SSL and Certificates: Edit" on the
// favcircles.com zone, and Custom Hostnames must be enabled there. Without
// either, `add` still ties the domain to the store and says what to do by hand.
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const { initializeFirebase, getFirestore } = require('../config/firebase');
const slugs = require('../services/venueSlugService');
const domains = require('../services/storeSiteDomains');

const CF = 'https://api.cloudflare.com/client/v4';
const token = process.env.CLOUDFLARE_API_TOKEN;

async function cf(path, { method = 'GET', body } = {}) {
  if (!token) return { success: false, errors: [{ message: 'CLOUDFLARE_API_TOKEN is not set in this shell' }] };
  const res = await fetch(`${CF}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined
  });
  return res.json().catch(() => ({ success: false, errors: [{ message: `HTTP ${res.status}` }] }));
}
const why = (r) => (r.errors || []).map((e) => e.message).join('; ') || 'unknown error';

async function zoneId() {
  const r = await cf(`/zones?name=${slugs.SITE_DOMAIN}`);
  if (!r.success || !r.result || !r.result[0]) throw new Error(`Cloudflare zone not found: ${why(r)}`);
  return r.result[0].id;
}

async function cloudflareHostname(zone, host) {
  const r = await cf(`/zones/${zone}/custom_hostnames?hostname=${encodeURIComponent(host)}`);
  if (!r.success) return { error: why(r) };
  return { row: (r.result || [])[0] || null };
}

const byHand = (host) => `   By hand: Cloudflare → favcircles.com → SSL/TLS → Custom Hostnames → Add Custom Hostname → ${host} (validation: HTTP).`;

function ownerSteps(host) {
  const labels = host.split('.');
  const name = labels.length > 2 ? labels.slice(0, -2).join('.') : '@';
  console.log(`\nSend the owner this DNS record (at whoever hosts ${labels.slice(-2).join('.')}):`);
  console.log(`   Type: CNAME    Name: ${name}    Value: ${domains.CNAME_TARGET}`);
  if (name === '@') {
    console.log('   A bare domain can only be a CNAME at DNS hosts that allow it (Cloudflare, or an "ALIAS/ANAME" record elsewhere).');
    console.log('   Simpler: use www as the main domain and forward the bare domain to it at the registrar.');
  } else if (name === 'www') {
    console.log(`   And forward the bare domain (${labels.slice(-2).join('.')}) to https://${host} at the registrar ("domain forwarding").`);
  }
  console.log('   If their DNS is on Cloudflare, the record must be "DNS only" (grey cloud).');
}

async function findVenue(db, slug) {
  const hit = await slugs.resolve(slug, { db });
  if (!hit || hit.retired) throw new Error(`No store has the address "${slug}".`);
  return hit.venueId;
}

async function answers(host, slug) {
  try {
    const res = await fetch(`https://${host}/${slug}/menu.json`, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    if (res.status !== 200) return { ok: false, note: `https://${host} answered ${res.status}` };
    const json = await res.json().catch(() => null);
    const got = json && json.data && json.data.slug;
    return got === slug ? { ok: true } : { ok: false, note: `https://${host} answered, but not with this store's page` };
  } catch (error) {
    return { ok: false, note: `https://${host} doesn't answer yet (${error.cause ? error.cause.code || error.cause.message : error.message})` };
  }
}

async function main() {
  const [cmd, a, b] = process.argv.slice(2).filter((x) => !x.startsWith('--'));
  const flag = (name) => process.argv.includes(`--${name}`);
  initializeFirebase();
  const db = getFirestore();

  if (cmd === 'add') {
    if (!a || !b) throw new Error('Usage: add <slug> <domain> [--alias]');
    const venueId = await findVenue(db, a);
    const added = await domains.addDomain(venueId, b, { alias: flag('alias'), db });
    console.log(`✅ ${added.host} is tied to ${a}${added.alias ? ' (redirects to its main domain)' : ''}.`);
    let registered = false;
    try {
      const zone = await zoneId();
      const existing = await cloudflareHostname(zone, added.host);
      if (existing.row) { registered = true; console.log(`✅ Cloudflare already knows it (certificate: ${existing.row.ssl ? existing.row.ssl.status : '?'}).`); }
      else {
        const r = await cf(`/zones/${zone}/custom_hostnames`, { method: 'POST', body: { hostname: added.host, ssl: { method: 'http', type: 'dv' } } });
        if (r.success) { registered = true; console.log('✅ Registered with Cloudflare; the certificate is issued once the owner\'s DNS points here.'); }
        else console.log(`⚠️ Cloudflare did not take it: ${why(r)}\n${byHand(added.host)}`);
      }
    } catch (error) { console.log(`⚠️ Cloudflare: ${error.message}\n${byHand(added.host)}`); }
    ownerSteps(added.host);
    console.log(`\nThen: node scripts/store-domain.js status ${added.host}${registered ? '' : '   (after adding it in Cloudflare)'}`);
    if (!domains.enabled()) console.log('\n⚠️ STORE_SITE_DOMAINS is not 1 in backend/.env: the server will not answer for store domains until it is set and deployed.');
    return;
  }

  if (cmd === 'status' || cmd === 'live') {
    if (!a) throw new Error(`Usage: ${cmd} <domain>`);
    const host = domains.normalizeDomain(a);
    const doc = await db.collection(domains.DOMAINS).doc(host).get();
    if (!doc.exists) throw new Error(`${host} isn't tied to a store. Add it first.`);
    const venueId = doc.data().venueId;
    const venue = (await db.collection('stickerVenues').doc(venueId).get()).data() || {};
    console.log(`${host} → ${venue.slug} (${venue.venueName || venue.placeName || venueId})${doc.data().alias ? ', redirects to the main domain' : ''}`);
    console.log(`Main address in links today: ${slugs.venuePageUrl(venue)}`);
    try {
      const got = await cloudflareHostname(await zoneId(), host);
      if (got.error) console.log(`Cloudflare: could not read (${got.error})`);
      else if (!got.row) console.log(`Cloudflare: not registered.\n${byHand(host)}`);
      else console.log(`Cloudflare: hostname ${got.row.status}, certificate ${got.row.ssl ? got.row.ssl.status : '?'}`);
    } catch (error) { console.log(`Cloudflare: ${error.message}`); }
    const check = doc.data().alias ? { ok: false, note: 'an alias only redirects' } : await answers(host, venue.slug);
    console.log(check.ok ? `✅ https://${host} answers with the store's page.` : `⏳ ${check.note}`);
    if (cmd === 'live') {
      if (!check.ok && !flag('force')) throw new Error('Not made live: the domain must answer with the store\'s page first (or pass --force).');
      await domains.goLive(venueId, host, { db });
      console.log(`✅ ${venue.slug}'s links, canonical address and sitemap now use https://${host}. (${venue.slug}.${slugs.SITE_DOMAIN} keeps working.)`);
    } else if (check.ok && venue.siteDomain !== host && !doc.data().alias) {
      console.log(`Next: node scripts/store-domain.js live ${host}`);
    }
    return;
  }

  if (cmd === 'remove') {
    if (!a) throw new Error('Usage: remove <domain>');
    const out = await domains.removeDomain(a, { db });
    console.log(out.removed ? `✅ ${out.host} is no longer tied to a store.` : `${out.host} wasn't tied to a store.`);
    try {
      const zone = await zoneId();
      const got = await cloudflareHostname(zone, out.host);
      if (got.row) {
        const r = await cf(`/zones/${zone}/custom_hostnames/${got.row.id}`, { method: 'DELETE' });
        console.log(r.success ? '✅ Removed from Cloudflare.' : `⚠️ Still in Cloudflare (${why(r)}); remove it under SSL/TLS → Custom Hostnames.`);
      } else if (got.error) console.log(`⚠️ Could not check Cloudflare (${got.error}); remove it under SSL/TLS → Custom Hostnames if it is there.`);
    } catch (error) { console.log(`⚠️ Cloudflare: ${error.message}`); }
    return;
  }

  if (cmd === 'list') {
    const snap = a ? await db.collection(domains.DOMAINS).where('venueId', '==', await findVenue(db, a)).get() : await db.collection(domains.DOMAINS).get();
    if (snap.empty) { console.log('No store domains yet.'); return; }
    for (const d of snap.docs) {
      const venue = (await db.collection('stickerVenues').doc(d.data().venueId).get()).data() || {};
      console.log(`${d.id} → ${venue.slug || d.data().venueId}${d.data().alias ? ' (alias)' : venue.siteDomain === d.id ? ' (live)' : ' (works, not the main address yet)'}`);
    }
    return;
  }
  throw new Error('Commands: add <slug> <domain> [--alias] | status <domain> | live <domain> [--force] | remove <domain> | list [slug]');
}

main().then(() => process.exit(0)).catch((error) => { console.error(`❌ ${error.message}`); process.exit(1); });
