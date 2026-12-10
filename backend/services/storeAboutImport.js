// backend/services/storeAboutImport.js
//
// The store's story from its own website, for its FavCircles website's About
// (Wes, 2026-12-10; see services/storeAbout.js for what shows when). Runs from
// a scheduled task, never on a page view, once per store: the home page and
// up to two "about / our story" pages on the same site are read, and a model
// picks the passages that say what the place is and its story. Only passages
// found word for word on those pages are kept, so the About is always the
// store's own words, never something a model wrote.
//
// Stored on the venue as siteAbout = { text, sourceUrl, importedAt, model }
// or { text: null, checkedAt, reason } when the site has nothing usable.

const { getFirestore } = require('../config/firebase');
const { STICKER_COLLECTIONS } = require('../models/StickerModels');
const { GLOBAL_COLLECTIONS } = require('../models/GlobalPlace');
const aiModels = require('../config/aiModels');
const { fetchPublic } = require('../utils/safeWebFetch');
const { readPage, builtInBrowser } = require('./scan/menuFromUrl');

const API_URL = 'https://api.anthropic.com/v1/messages';
const JOB = 'storeAbout';
const MAX_ABOUT = 600;
const PAGE_CHARS = 9000;
const MAX_ABOUT_PAGES = 2;
const RECHECK_DAYS = 60;
const TIMEOUT_MS = 30000;

// Not the store's own website: social profiles, listings, delivery apps
const NOT_OWN_SITE = /(^|\.)(facebook|instagram|twitter|x|tiktok|linktr|linkin|yelp|tripadvisor|doordash|ubereats|grubhub|postmates|seamless|google|goo|g|favcircles|opentable|resy|exploretock|youtube|foursquare|square|squareup|toasttab|clover)\.(com|ee|bio|gl|page|link|site)$/i;

/** The store's own website from its Google record, or null. Pure. */
function ownSiteOf(place, venue) {
  const raw = (place && place.googleData && place.googleData.website) || (place && place.website) || (venue && venue.website) || null;
  if (!raw) return null;
  let url;
  try { url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch (e) { return null; }
  if (NOT_OWN_SITE.test(url.hostname) || builtInBrowser(url.toString())) return null;
  return url.toString();
}

const bareHost = (u) => { try { return new URL(u).hostname.replace(/^www\./i, '').toLowerCase(); } catch (e) { return null; } };

/** Same-site links that look like an About / Our story page, best first. Pure. */
function aboutLinks(links, homeUrl) {
  const host = bareHost(homeUrl);
  const home = String(homeUrl).replace(/[#?].*$/, '').replace(/\/$/, '');
  const score = (l) => {
    const words = `${l.url} ${l.text}`.toLowerCase();
    if (/our.?story|about.?us|who.?we.?are/.test(words)) return 0;
    if (/\babout\b|\bstory\b|history|mission|our.?team|meet.?the/.test(words)) return 1;
    return null;
  };
  const seen = new Set();
  return links
    .filter((l) => bareHost(l.url) === host && /^https:/i.test(l.url))
    .map((l) => ({ ...l, url: l.url.replace(/#.*$/, ''), rank: score(l) }))
    .filter((l) => l.rank !== null && l.url.replace(/\/$/, '') !== home && !/\.(pdf|jpe?g|png)$/i.test(l.url))
    .sort((a, b) => a.rank - b.rank)
    .filter((l) => (seen.has(l.url) ? false : seen.add(l.url)))
    .slice(0, MAX_ABOUT_PAGES);
}

const MIN_ABOUT = 60;
// Sign-up and site chrome lines, never an About
const NOT_ABOUT = /\b(sign up|subscribe|newsletter|be the first to know|coming soon|we launch|cookies?|privacy policy|all rights reserved|join our (mailing|email) list)\b/i;

// A street address ("…Charlotte, NC 28204-3262"; 2026-12-10: Target's "About" was its address)
const ADDRESS = /\b[A-Z]{2},?\s+\d{5}(-\d{4})?\b/;

const norm = (s) => String(s || '').toLowerCase().replace(/[‘’‛]/g, "'").replace(/[“”]/g, '"')
  .replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();

/**
 * The model's passages kept only where they appear word for word on the
 * pages, joined and cut at a sentence end to MAX_ABOUT. Null when none. Pure.
 */
function keepOwnWords(excerpts, sourceText) {
  const source = norm(sourceText);
  const kept = [];
  const seen = new Set();
  for (const raw of Array.isArray(excerpts) ? excerpts : []) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim();
    if (text.length < 30 || seen.has(norm(text)) || !source.includes(norm(text)) || NOT_ABOUT.test(text) || ADDRESS.test(text)) continue;
    seen.add(norm(text));
    kept.push(/[.!?]["')]?$/.test(text) ? text : `${text}.`);
  }
  if (!kept.length) return null;
  let about = '';
  for (const piece of kept) {
    const next = about ? `${about} ${piece}` : piece;
    if (next.length > MAX_ABOUT) break;
    about = next;
  }
  if (!about) {
    const cut = kept[0].slice(0, MAX_ABOUT);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    about = end > 80 ? cut.slice(0, end + 1) : null;
  }
  // Too short to tell anyone what the place is (2026-12-10: a site's
  // "Be the first to know when we launch." is not an About)
  return about && about.length >= MIN_ABOUT ? about : null;
}

const SYSTEM = `You read a local business's own website and pick the passages that would make a good "About" on its page: what the place is, what it serves or sells, and its story (who started it, why, what makes it theirs).
- Copy passages EXACTLY as written on the pages (same words, same order); never rewrite, summarize or add words.
- Prefer 1 to 4 consecutive sentences, together under 550 characters.
- Skip menus, prices, hours, addresses, phone numbers, cookie notices, newsletter sign-ups, job ads, navigation and reviews.
- If the pages don't describe the business itself, return no excerpts.`;

const TOOL = {
  name: 'store_about',
  description: 'Passages copied word for word from the pages.',
  input_schema: {
    type: 'object',
    properties: { excerpts: { type: 'array', items: { type: 'string' }, description: 'Exact passages, in reading order. Empty when nothing fits.' } },
    required: ['excerpts']
  }
};

async function pickExcerpts(name, pages, { fetchImpl = fetch } = {}) {
  const model = aiModels.modelFor(JOB);
  const content = `Business: ${name}\n\n${pages.map((p) => `=== ${p.url}\n${p.text}`).join('\n\n')}`;
  const res = await fetchImpl(API_URL, {
    method: 'POST',
    headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model, max_tokens: 800, system: SYSTEM,
      messages: [{ role: 'user', content }],
      tools: [TOOL], tool_choice: { type: 'tool', name: TOOL.name }
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`About model answered ${res.status}`);
  const body = await res.json();
  const block = (body.content || []).find((b) => b.type === 'tool_use');
  return { excerpts: (block && block.input && block.input.excerpts) || [], model, cents: aiModels.costCents(body.usage, model) };
}

const htmlType = (t) => t === 'text/html' || t === 'application/xhtml+xml';

async function readSite(url, fetch) {
  const page = await fetch(url, { accept: 'text/html', allowType: htmlType, maxBytes: 3 * 1024 * 1024 });
  return { url: page.url, ...readPage(page.body.toString('utf8'), page.url) };
}

/**
 * Reads one store's site and returns what to store as siteAbout. Never
 * throws for a site that is down or says nothing: that's { text: null, reason }.
 */
async function importAbout({ venue, place }, { fetch = fetchPublic, pick = pickExcerpts, now = new Date() } = {}) {
  const checkedAt = now.toISOString();
  const site = ownSiteOf(place, venue);
  if (!site) return { text: null, checkedAt, reason: 'no_own_site' };
  let home;
  try { home = await readSite(site, fetch); } catch (e) { return { text: null, checkedAt, reason: 'site_unreachable', sourceUrl: site }; }
  const pages = [];
  for (const link of aboutLinks(home.links, home.url)) {
    try {
      const got = await readSite(link.url, fetch);
      if (got.text.length >= 80) pages.push({ url: got.url, text: got.text.slice(0, PAGE_CHARS) });
    } catch (e) { /* the home page may still say enough */ }
  }
  pages.push({ url: home.url, text: home.text.slice(0, PAGE_CHARS) });
  const name = (place && place.name) || venue.venueName || 'this business';
  const { excerpts, model, cents } = await pick(name, pages);
  const text = keepOwnWords(excerpts, pages.map((p) => p.text).join('\n'));
  if (!text) return { text: null, checkedAt, reason: 'nothing_about', sourceUrl: home.url, model, cents };
  // Credit the page the words came from
  const from = pages.find((p) => norm(p.text).includes(norm(text.split(/(?<=[.!?])\s/)[0]).replace(/\.$/, ''))) || pages[0];
  return { text, sourceUrl: from.url, importedAt: checkedAt, checkedAt, model, cents };
}

/** Whether a store still needs a look: no owner About, and not checked lately. Pure. */
function needsImport(venue, place, ownerText, now = new Date()) {
  if (ownerText || !ownSiteOf(place, venue)) return false;
  const s = venue.siteAbout;
  if (!s) return true;
  if (s.text) return false;
  const last = Date.parse(s.checkedAt || 0) || 0;
  return now.getTime() - last > RECHECK_DAYS * 86400000;
}

/** The scheduled run: up to `limit` stores per run. */
async function importMissing({ limit = 20, db = getFirestore(), dryRun = false, only = null } = {}) {
  const { aboutText } = require('./orders/webOrderService');
  const snap = only
    ? { docs: [await db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(only).get()] }
    : await db.collection(STICKER_COLLECTIONS.STICKER_VENUES).where('active', '==', true).get();
  const results = [];
  let cents = 0;
  for (const doc of snap.docs) {
    if (results.length >= limit) break;
    if (!doc.exists) continue;
    const venue = { venueId: doc.id, ...doc.data() };
    if (!venue.globalPlaceId) continue;
    const placeDoc = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(venue.globalPlaceId).get().catch(() => null);
    const place = placeDoc && placeDoc.exists ? placeDoc.data() : null;
    const ownerText = aboutText((place && place.description) || venue.description || '');
    if (!only && !needsImport(venue, place, ownerText)) continue;
    try {
      const about = await importAbout({ venue, place });
      cents += about.cents || 0;
      const { cents: _c, ...stored } = about;
      if (!dryRun) await doc.ref.set({ siteAbout: stored }, { merge: true });
      results.push({ venueId: venue.venueId, name: venue.venueName, found: !!about.text, reason: about.reason || null, sourceUrl: about.sourceUrl || null, text: about.text || null });
    } catch (error) {
      console.warn('Store About import failed for', venue.venueId, venue.venueName, '-', error.message);
      results.push({ venueId: venue.venueId, name: venue.venueName, found: false, error: error.message });
    }
  }
  return { checked: results.length, found: results.filter((r) => r.found).length, cents: Math.round(cents * 100) / 100, results };
}

module.exports = { ownSiteOf, aboutLinks, keepOwnWords, importAbout, needsImport, importMissing };
