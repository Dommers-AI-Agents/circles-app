// backend/services/scan/menuFromUrl.js — a store's menu read from its own
// website (Wes, 2026-12-05: "can we have AI read in their menu from a URL
// like rhinomarket.com/menu"). The address can be the menu page, a menu PDF
// or a photo of the menu. A page's text goes to the reader along with the
// menu PDF it links to, if any (many sites list the dishes on the page and
// keep the prices in the PDF). Same draft as a photo scan: nothing is saved
// until the owner checks it in the menu editor.
const { Parser } = require('htmlparser2');
const { ServiceError } = require('../../utils/serviceError');
const { fetchPublic } = require('../../utils/safeWebFetch');
const images = require('./images');
const browserRender = require('./browserRender');

const MAX_PAGE_BYTES = 4 * 1024 * 1024;
const MAX_TEXT_CHARS = 60000;
const MIN_TEXT_CHARS = 120;
const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'svg', 'template', 'iframe', 'head']);
const BLOCK_TAGS = new Set(['br', 'p', 'div', 'li', 'tr', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article', 'header', 'footer', 'ul', 'ol', 'table', 'dt', 'dd', 'figcaption', 'span']);

/**
 * A page's readable text (block tags become line breaks, entities decoded)
 * and its links with their words. Pure.
 */
function readPage(html, baseUrl) {
  const lines = [];
  let line = '';
  const links = [];
  let skip = 0;
  let link = null;
  const breakLine = () => { const t = line.replace(/\s+/g, ' ').trim(); if (t) lines.push(t); line = ''; };
  const parser = new Parser({
    onopentag(name, attrs) {
      if (SKIP_TAGS.has(name)) { skip += 1; return; }
      if (BLOCK_TAGS.has(name) && name !== 'span') breakLine();
      if (name === 'a' && attrs.href) link = { href: attrs.href, text: '' };
    },
    ontext(text) {
      if (skip) return;
      line += text;
      if (link) link.text += text;
    },
    onclosetag(name) {
      if (SKIP_TAGS.has(name)) { skip = Math.max(0, skip - 1); return; }
      if (name === 'a' && link) {
        try { links.push({ url: new URL(link.href, baseUrl).toString(), text: link.text.replace(/\s+/g, ' ').trim() }); } catch (e) { /* bad href */ }
        link = null;
      }
      if (BLOCK_TAGS.has(name) && name !== 'span') breakLine();
    }
  }, { decodeEntities: true, lowerCaseTags: true });
  parser.write(String(html || ''));
  parser.end();
  breakLine();
  // Drop repeated lines (menus, footers) while keeping order
  const seen = new Set();
  const text = lines.filter((l) => (seen.has(l) ? false : seen.add(l))).join('\n').slice(0, MAX_TEXT_CHARS);
  return { text, links };
}

/** The menu PDF a page links to: "menu" in its address or words, not catering. Pure. */
function menuPdfLink(links) {
  const pdfs = links.filter((l) => /\.pdf(?:$|[?#])/i.test(l.url));
  const isMenu = (l) => /menu/i.test(`${l.url} ${l.text}`);
  const isSide = (l) => /cater|wine.?list|kids|allergen|nutrition|event|gift/i.test(`${l.url} ${l.text}`);
  return (pdfs.find((l) => isMenu(l) && !isSide(l)) || null);
}

/** Hosts whose pages build the menu with JavaScript (online ordering builders). Pure. */
const BROWSER_BUILT_HOSTS = [/\.square\.site$/i, /(^|\.)squareup\.com$/i, /(^|\.)toasttab\.com$/i, /(^|\.)clover\.com$/i,
  /(^|\.)order\.online$/i, /(^|\.)chownow\.com$/i, /(^|\.)olo\.com$/i, /(^|\.)menufy\.com$/i];
function builtInBrowser(url) {
  try { const host = new URL(url).hostname; return BROWSER_BUILT_HOSTS.some((re) => re.test(host)); } catch (e) { return false; }
}

const allowType = (t) => t === 'text/html' || t === 'application/xhtml+xml' || t === 'application/pdf' || t.startsWith('image/') || t === 'text/plain';

/**
 * The page's text as a browser shows it, or null when the renderer is off,
 * fails, or finds no more than the plain fetch did. `target` keeps the
 * address's #fragment (Square Online picks the menu from it).
 */
async function renderInBrowser(target, fetchedUrl, { render = browserRender } = {}) {
  if (!render.configured()) return null;
  const raw = String(target || '').trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  const address = builtInBrowser(withScheme) ? withScheme.replace(/^http:/i, 'https:') : fetchedUrl;
  try {
    const page = await render.renderPage(address);
    const text = String(page.text || '').slice(0, MAX_TEXT_CHARS);
    if (text.length < MIN_TEXT_CHARS) return null;
    return { sources: [], text, sourceUrl: page.url || address, pdfUrl: null, rendered: true };
  } catch (e) {
    console.warn('Menu renderer failed:', address, e.message);
    return null;
  }
}

/**
 * What to hand the menu reader for this address:
 * { sources: [pdf or image prepared like an upload], text, sourceUrl, pdfUrl }.
 */
async function gather(target, { fetch = fetchPublic } = {}) {
  const page = await fetch(target, { accept: 'text/html,application/pdf,image/*;q=0.8,*/*;q=0.5', allowType, maxBytes: MAX_PAGE_BYTES });
  if (page.contentType === 'application/pdf') {
    return { sources: [images.preparePdf(page.body.toString('base64'))], text: null, sourceUrl: page.url, pdfUrl: page.url };
  }
  if (page.contentType.startsWith('image/')) {
    return { sources: await images.prepare([page.body.toString('base64')]), text: null, sourceUrl: page.url, pdfUrl: null };
  }
  const { text, links } = page.contentType === 'text/plain' ? { text: page.body.toString('utf8').slice(0, MAX_TEXT_CHARS), links: [] } : readPage(page.body.toString('utf8'), page.url);
  const pdfLink = menuPdfLink(links);
  let pdf = null;
  if (pdfLink) {
    try {
      const got = await fetch(pdfLink.url, { accept: 'application/pdf', allowType: (t) => t === 'application/pdf' || t === 'application/octet-stream', maxBytes: images.MAX_TOTAL_BYTES });
      pdf = images.preparePdf(got.body.toString('base64'));
    } catch (e) {
      // The page's own text is still worth reading
      console.warn('Menu PDF skipped:', pdfLink.url, e.message);
    }
  }
  if (!pdf && text.length < MIN_TEXT_CHARS) {
    // Online ordering sites (Square Online, Toast, Clover…) build the menu in
    // the browser, so the page itself carries no menu text (Wes, 2026-12-10:
    // finderscoffee.square.site)
    if (builtInBrowser(page.url)) {
      // Open it in a browser (the private menu renderer) and read what it shows
      const rendered = await renderInBrowser(target, page.url);
      if (rendered) return rendered;
      throw new ServiceError(422, 'menu_built_in_browser', 'That ordering site builds its menu in your browser, so we can’t read it from the address yet. Choose a PDF of your menu or photograph it instead.');
    }
    throw new ServiceError(422, 'menu_not_found', 'We couldn’t find a menu on that page. Try the address of the menu itself, its PDF, or scan photos of it.');
  }
  return { sources: pdf ? [pdf] : [], text, sourceUrl: page.url, pdfUrl: pdf ? pdfLink.url : null };
}

module.exports = { readPage, menuPdfLink, gather, builtInBrowser, renderInBrowser, MAX_TEXT_CHARS };
