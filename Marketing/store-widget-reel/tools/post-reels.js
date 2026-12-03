#!/usr/bin/env node
// post-reels.js <reels.json> — publish each { video_url, caption, thumb_offset } as an
// Instagram Reel on @favcircles (Graph API: create container → wait FINISHED →
// media_publish). The token is read from Firestore integrations/instagram and
// never printed. Run from backend/ (firebase-admin + service account there).
const path = require('path');
const backend = path.resolve(__dirname, '../../../backend');
const admin = require(path.join(backend, 'node_modules/firebase-admin'));
admin.initializeApp({ credential: admin.credential.cert(require(path.join(backend, 'config/firebase-service-account.json'))) });
const reels = require(path.resolve(process.argv[2]));
const G = 'https://graph.instagram.com/v21.0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const integ = (await admin.firestore().collection('integrations').doc('instagram').get()).data() || {};
  const token = integ.accessToken || integ.token;
  const user = integ.igUserId || integ.userId || '17841476136545154';
  if (!token) throw new Error('no token in integrations/instagram');
  for (const r of reels) {
    const body = new URLSearchParams({ media_type: 'REELS', video_url: r.video_url, caption: r.caption,
      share_to_feed: 'true', thumb_offset: String(r.thumb_offset || 0), access_token: token });
    const c = await (await fetch(`${G}/${user}/media`, { method: 'POST', body })).json();
    if (!c.id) { console.log('✗ container', r.name, JSON.stringify(c.error || c)); continue; }
    let status = '';
    for (let i = 0; i < 60 && status !== 'FINISHED' && status !== 'ERROR'; i++) {
      await sleep(5000);
      status = (await (await fetch(`${G}/${c.id}?fields=status_code&access_token=${token}`)).json()).status_code;
    }
    if (status !== 'FINISHED') { console.log('✗ processing', r.name, status); continue; }
    const p = await (await fetch(`${G}/${user}/media_publish`, { method: 'POST',
      body: new URLSearchParams({ creation_id: c.id, access_token: token }) })).json();
    if (!p.id) { console.log('✗ publish', r.name, JSON.stringify(p.error || p)); continue; }
    const link = (await (await fetch(`${G}/${p.id}?fields=permalink&access_token=${token}`)).json()).permalink;
    console.log('✓', r.name, link);
  }
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
