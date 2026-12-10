// backend/services/scan/browserRender.js — an online-ordering page's text as a
// browser shows it, from the private menu-renderer Cloud Run service
// (menu-renderer/ at the repo root; Wes, 2026-12-10: "yes to headless browse
// to read menus"). The backend calls it with its own Google identity token;
// nobody else can. MENU_RENDERER_URL unset = off (the importer then says to
// use a PDF or photos, as before).
const { GoogleAuth } = require('google-auth-library');

const TIMEOUT_MS = 55000;
let clientPromise = null;

const configured = () => Boolean(process.env.MENU_RENDERER_URL);

/** { url, title, text, links } for an ordering page; throws when it can't. */
async function renderPage(url, { request } = {}) {
  const base = String(process.env.MENU_RENDERER_URL || '').replace(/\/$/, '');
  if (!base) throw new Error('Menu renderer not configured');
  if (!request) {
    if (!clientPromise) clientPromise = new GoogleAuth().getIdTokenClient(base).catch((e) => { clientPromise = null; throw e; });
    const client = await clientPromise;
    request = (opts) => client.request(opts);
  }
  const res = await request({ url: `${base}/render`, method: 'POST', data: { url }, timeout: TIMEOUT_MS });
  const data = res && res.data;
  if (!data || typeof data.text !== 'string') throw new Error('Menu renderer gave no text');
  return data;
}

module.exports = { configured, renderPage };
