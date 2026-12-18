// backend/services/storeSiteDesign.js — a store's own website design (Wes,
// 2026-12-04: "I am able to use Claude to make any updates and completely
// design my website. Can't we offer the store owners the same capabilities
// using an AI assistant"). The owner's assistant writes the page in HTML and
// CSS; the store's live parts (menu and ordering, waitlist, rewards, hours…)
// are blocks it places with <fc-block name="menu"></fc-block>.
//
// This file is the rules, with no database in it: what an owner's page may
// contain, and how it is cleaned. Everything is an allow-list, parsed with a
// real parser, because the page is served under favcircles.com to customers
// who order there: no scripts, no forms, no frames, nothing loaded from a
// host that isn't ours. Only the cleaned copy is ever stored or shown.
const sanitizeHtml = require('sanitize-html');
const { Parser } = require('htmlparser2');
const postcss = require('postcss');

const MAX_HTML = 150 * 1024;
const MAX_CSS = 100 * 1024;
const MAX_TITLE = 70;
const MAX_DESCRIPTION = 160;
const MAX_FONTS = 4;

// The store's live parts, in the order the standard page shows them
const BLOCKS = {
  cover: 'The cover photo, full width',
  name: 'The store’s name as the page’s main heading',
  address: 'The address, linked to directions',
  phone: 'The phone number, linked to call',
  hours: 'Opening hours (opens on tap)',
  buttons: 'Directions, Call, Website and the store’s own buttons (Reserve, Order, Catering…)',
  about: 'The store’s description',
  score: 'The FavCircles score and Google rating',
  photos: 'The photo strip',
  news: 'What’s on: live announcements and events',
  menu: 'The menu, with online ordering when the store has it on',
  waitlist: 'The waitlist, when the store has it on',
  rewards: 'How customers earn points and the rewards'
};
const BLOCK_KEYS = Object.keys(BLOCKS);

// Pictures and CSS images may only come from our own storage bucket (where
// store photos live) and our own sites. The storage HOST alone is not enough:
// firebasestorage.googleapis.com serves every Google customer's bucket, so
// the bucket's path is part of the rule, here and in the page's policy.
const BUCKET = () => require('../utils/storageBucket').storageBucketName();
const { isStorageImageUrl, FIREBASE_HOST: STORAGE_HOST } = require('../utils/storageImageUrl');
const bucketPath = () => `/v0/b/${BUCKET()}/o/`;
const IMAGE_HOSTS = [STORAGE_HOST, 'favcircles.com'];
const imageUrlAllowed = (value) => {
  try {
    const text = String(value).trim();
    // No backslashes or control characters: a browser and this check must read the same address
    if (/[\\\s\u0000-\u001f]/.test(text)) return false;
    const u = new URL(text);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
    const h = u.hostname.toLowerCase();
    // Our bucket on the storage host: the one rule, utils/storageImageUrl
    if (h === STORAGE_HOST) return isStorageImageUrl(text, { buckets: [BUCKET()], hosts: [STORAGE_HOST] });
    return h === 'favcircles.com' || h.endsWith('.favcircles.com');
  } catch (e) { return false; }
};

const TAGS = [
  'div', 'span', 'section', 'article', 'header', 'footer', 'main', 'nav', 'aside',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'a', 'img', 'figure', 'figcaption', 'blockquote', 'strong', 'b', 'em', 'i', 'u', 's', 'small',
  'sub', 'sup', 'mark', 'time', 'address', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'caption', 'details', 'summary', 'fc-block'
];
// Dropped with everything inside them
const DROPPED_WHOLE = ['script', 'style', 'textarea', 'option', 'noscript', 'title', 'head', 'template', 'iframe', 'object', 'embed', 'svg', 'math', 'select', 'audio', 'video', 'canvas'];
// The wrapper of a whole document: the tags go, what's inside stays (not worth a note)
const SILENT = new Set(['html', 'body', 'head', 'title', 'meta', 'link', 'style', '!doctype']);

// ids the ordering and waitlist scripts look up: an owner's element must not answer for them
const RESERVED_IDS = new Set([
  'bar', 'viewOrder', 'barCount', 'barTotal', 'itemDialog', 'itemName', 'itemDesc', 'itemPrice', 'qtyMinus', 'qty', 'qtyPlus',
  'itemNote', 'itemAdd', 'itemRemove', 'itemClose', 'cartDialog', 'cartTitle', 'cartLines', 'cartTotal', 'checkout', 'pickup',
  'cardBox', 'cardElement', 'checkoutError', 'placeBtn', 'cartClose', 'menu-data', 'menu', 'menu-top', 'news', 'waitlist',
  'waitlistStatus', 'waitlistScan', 'waitlistForm', 'waitlistError', 'waitlistLeave', 'waitlist-data'
]);

// ---- CSS

/** CSS escapes resolved (\75 rl → url), comments gone, lower case: what a browser would read, for checking only. */
const readable = (text) => String(text || '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\\([0-9a-f]{1,6})\s?/gi, (m, hex) => { const n = parseInt(hex, 16); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; })
  .replace(/\\([\s\S])/g, '$1')
  .toLowerCase();

const BAD_VALUE = /expression\s*\(|javascript\s*:|vbscript\s*:|image-set\s*\(|\bimage\s*\(|cross-fade\s*\(|element\s*\(|\bsrc\s*\(|@import/;
const BAD_PROPS = new Set(['behavior', '-moz-binding']);
const AT_RULES = new Set(['media', 'supports', 'keyframes', '-webkit-keyframes', 'container', 'layer']);

/** Why a declaration can't stay, or null. */
const declarationProblem = (prop, value) => {
  const p = readable(prop).trim();
  const v = readable(value);
  if (BAD_PROPS.has(p)) return `${p} is not allowed`;
  if (BAD_VALUE.test(v)) return `${p}: that value is not allowed`;
  const urls = v.match(/url\s*\(/g) || [];
  if (urls.length) {
    // An escape inside an address reads one way here and another in a browser: none allowed
    if (String(value).includes('\\')) return `${p}: write url("https://…") plainly`;
    // Every url(...) must be a picture on our own hosts, written plainly
    const plain = [...String(value).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']*))\s*\)/gi)];
    if (plain.length !== urls.length) return `${p}: write url("https://…") plainly`;
    for (const m of plain) {
      const target = m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3];
      if (!imageUrlAllowed(target)) return `${p}: images must be the store's own photos or ones added with add_store_website_image`;
    }
  }
  return null;
};

/** Clean a stylesheet. → { css, removed: [what and why] } */
function cleanCss(input) {
  const removed = [];
  const text = String(input || '');
  if (!text.trim()) return { css: '', removed };
  let root;
  try { root = postcss.parse(text); } catch (error) {
    return { css: '', removed: [`The CSS could not be read (${String(error.reason || error.message).slice(0, 120)}), so none of it was kept`] };
  }
  root.walkAtRules((rule) => {
    if (!AT_RULES.has(rule.name.toLowerCase())) { removed.push(`@${rule.name} (not allowed${rule.name.toLowerCase() === 'import' || rule.name.toLowerCase() === 'font-face' ? '; name Google Fonts in "fonts" instead' : ''})`); rule.remove(); }
  });
  root.walkDecls((decl) => {
    const problem = declarationProblem(decl.prop, decl.value);
    if (problem) { removed.push(`CSS ${problem}`); decl.remove(); }
  });
  root.walkComments((c) => c.remove());
  // "</style" can't end our style block: the cleaned text never holds a '<' followed by '/'
  const css = root.toString().replace(/<\//g, '<\\/').trim();
  return { css, removed: [...new Set(removed)] };
}

/** Clean one style="" attribute. */
const cleanInlineStyle = (style, removed) => {
  let root;
  try { root = postcss.parse(`a{${style}}`); } catch (e) { removed.push('A style="" that could not be read'); return ''; }
  const kept = [];
  root.walkAtRules((r) => r.remove());
  root.walkDecls((decl) => {
    const problem = declarationProblem(decl.prop, decl.value);
    if (problem) removed.push(`style ${problem}`); else kept.push(`${decl.prop}:${decl.value}${decl.important ? ' !important' : ''}`);
  });
  return kept.join(';');
};

// ---- HTML

/** What the page asked for that can't stay, and any <style> blocks inside it (moved to the CSS). */
const survey = (html) => {
  const removed = [];
  const styles = [];
  let inStyle = false;
  let buffer = '';
  const parser = new Parser({
    onopentag(name, attribs) {
      if (name === 'style') { inStyle = true; buffer = ''; return; }
      if (!TAGS.includes(name) && !SILENT.has(name)) removed.push(`<${name}> (not allowed${name === 'script' ? ': the page can’t run its own code' : name === 'form' || name === 'input' || name === 'button' ? ': the page can’t collect input; use the menu and waitlist blocks' : ''})`);
      for (const key of Object.keys(attribs)) if (/^on/i.test(key)) removed.push(`${key}="…" (the page can’t run its own code)`);
    },
    ontext(text) { if (inStyle) buffer += text; },
    onclosetag(name) { if (name === 'style' && inStyle) { inStyle = false; styles.push(buffer); } }
  }, { decodeEntities: true, lowerCaseTags: true });
  parser.write(String(html || ''));
  parser.end();
  return { removed, styles };
};

/** Clean the page's HTML. → { html, removed, blocks: [block names placed], styles: [css found inside it] } */
function cleanHtml(input) {
  // <fc-block name="menu"/> is not self-closing to an HTML parser: it would swallow what follows
  const source = String(input || '').replace(/<fc-block\b([^>]*?)\/\s*>/gi, '<fc-block$1></fc-block>');
  const { removed, styles } = survey(source);
  const blocks = [];
  const html = sanitizeHtml(source, {
    allowedTags: TAGS,
    nonTextTags: DROPPED_WHOLE,
    allowedAttributes: {
      '*': ['class', 'id', 'style', 'title', 'role', 'lang', 'aria-label', 'aria-hidden'],
      a: ['href', 'target', 'rel'],
      img: ['src', 'alt', 'width', 'height', 'loading'],
      td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan', 'scope'],
      time: ['datetime'], details: ['open'],
      'fc-block': ['name']
    },
    allowedSchemes: ['https', 'http', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['https'] },
    allowProtocolRelative: false,
    parseStyleAttributes: false,
    transformTags: {
      '*': (tagName, attribs) => {
        const a = { ...attribs };
        if (a.style !== undefined) { a.style = cleanInlineStyle(a.style, removed); if (!a.style) delete a.style; }
        if (a.id !== undefined && (RESERVED_IDS.has(a.id) || !/^[A-Za-z][\w-]{0,63}$/.test(a.id))) {
          removed.push(`id="${String(a.id).slice(0, 40)}" (that id belongs to the page’s own parts; pick another)`);
          delete a.id;
        }
        if (tagName === 'a') {
          a.rel = 'noopener';
          if (a.target !== undefined) a.target = '_blank';
        }
        if (tagName === 'img') {
          if (!imageUrlAllowed(a.src)) {
            removed.push(`<img src="${String(a.src || '').slice(0, 80)}"> (pictures must be the store’s own photos or ones added with add_store_website_image)`);
            delete a.src;
          } else if (!a.loading) a.loading = 'lazy';
        }
        if (tagName === 'fc-block') {
          const name = String(a.name || '').toLowerCase();
          if (!BLOCK_KEYS.includes(name)) { removed.push(`<fc-block name="${String(a.name || '').slice(0, 30)}"> (blocks are: ${BLOCK_KEYS.join(', ')})`); return { tagName, attribs: {} }; }
          if (blocks.includes(name)) { removed.push(`A second <fc-block name="${name}"> (each block goes on the page once)`); return { tagName, attribs: {} }; }
          blocks.push(name);
          return { tagName, attribs: { name } };
        }
        return { tagName, attribs: a };
      }
    },
    exclusiveFilter: (frame) => (frame.tag === 'img' && !frame.attribs.src) || (frame.tag === 'fc-block' && !frame.attribs.name)
  }).trim();
  return { html, removed: [...new Set(removed)], blocks, styles };
}

// ---- the whole design

const oneLine = (v, max) => String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max) || null;

/** Google Fonts by name: "Playfair Display" or "Inter:400,700". → { fonts, removed } */
function cleanFonts(input) {
  const removed = [];
  const fonts = [];
  for (const raw of Array.isArray(input) ? input : []) {
    const m = /^\s*([A-Za-z0-9][A-Za-z0-9 ]{1,39})\s*(?::\s*([1-9]00(?:\s*,\s*[1-9]00){0,8}))?\s*$/.exec(String(raw));
    if (!m) { removed.push(`Font "${String(raw).slice(0, 40)}" (name a Google Font, like "Playfair Display" or "Inter:400,700")`); continue; }
    const family = m[1].replace(/\s+/g, ' ').trim();
    const weights = m[2] ? [...new Set(m[2].split(',').map((w) => w.trim()))].sort() : [];
    if (fonts.some((f) => f.family.toLowerCase() === family.toLowerCase())) continue;
    if (fonts.length >= MAX_FONTS) { removed.push(`Font "${family}" (up to ${MAX_FONTS} fonts)`); continue; }
    fonts.push({ family, weights });
  }
  return { fonts, removed };
}

/** The stylesheet link for a design's fonts, or null. */
const fontsHref = (fonts) => (fonts && fonts.length
  ? `https://fonts.googleapis.com/css2?${fonts.map((f) => `family=${encodeURIComponent(f.family).replace(/%20/g, '+')}${f.weights && f.weights.length ? `:wght@${f.weights.join(';')}` : ''}`).join('&')}&display=swap`
  : null);

/**
 * Clean a whole design as the owner's assistant sent it.
 * → { design: { html, css, fonts, title, description, blocks }, removed, notes, errors }
 * `errors` means nothing should be saved; `removed` is what was taken out;
 * `notes` are things the owner should hear (no menu block → no ordering).
 */
function cleanDesign(input = {}) {
  const errors = [];
  const rawHtml = String(input.html === undefined || input.html === null ? '' : input.html);
  const rawCss = String(input.css === undefined || input.css === null ? '' : input.css);
  if (!rawHtml.trim()) errors.push('Send the page’s HTML.');
  if (Buffer.byteLength(rawHtml) > MAX_HTML) errors.push(`The HTML is too long (up to ${MAX_HTML / 1024} KB).`);
  if (Buffer.byteLength(rawCss) > MAX_CSS) errors.push(`The CSS is too long (up to ${MAX_CSS / 1024} KB).`);
  if (errors.length) return { design: null, removed: [], notes: [], errors };

  const page = cleanHtml(rawHtml);
  const sheet = cleanCss([rawCss, ...page.styles].filter((s) => s && s.trim()).join('\n'));
  const fonts = cleanFonts(input.fonts);
  if (!page.html) errors.push('Nothing was left of the page after cleaning. Send HTML made of ordinary tags (sections, headings, paragraphs, links, pictures).');
  if (Buffer.byteLength(sheet.css) > MAX_CSS) errors.push(`The CSS is too long (up to ${MAX_CSS / 1024} KB).`);

  const notes = [];
  if (!page.blocks.includes('menu')) notes.push('No menu block: the menu and online ordering won’t be on the page. Add <fc-block name="menu"></fc-block> to show them.');
  if (!page.blocks.includes('name') && !/<h1[\s>]/i.test(page.html)) notes.push('No main heading: add <fc-block name="name"></fc-block> or your own <h1>.');
  if (!page.blocks.includes('waitlist')) notes.push('No waitlist block: if the store runs a waitlist, it won’t show on the page.');
  if (!page.blocks.includes('rewards')) notes.push('No rewards block: the page won’t say how customers earn points here.');

  return {
    design: errors.length ? null : {
      html: page.html, css: sheet.css, fonts: fonts.fonts,
      title: oneLine(input.title, MAX_TITLE), description: oneLine(input.description, MAX_DESCRIPTION),
      blocks: page.blocks
    },
    removed: [...page.removed, ...sheet.removed, ...fonts.removed],
    notes, errors
  };
}

const BLOCK_OPEN = /<fc-block name="([a-z]+)">/g;

/** The page body: the cleaned HTML with each block's live content dropped in (a block with nothing to show leaves nothing). */
const fillBlocks = (html, parts) => String(html || '')
  .replace(BLOCK_OPEN, (m, name) => (BLOCK_KEYS.includes(name) ? (parts[name] || '') : ''))
  .replace(/<\/?fc-block[^>]*>/g, '');

/**
 * The response's Content-Security-Policy for a designed page: the site's own
 * policy, with pictures narrowed to our hosts and Google Fonts let in when
 * the design names fonts. `current` is the header already set.
 */
function designCsp(current, { fonts = [] } = {}) {
  const parts = String(current || '').split(';').map((d) => d.trim()).filter(Boolean);
  if (!parts.length) return current;
  const set = {
    'img-src': ["'self'", 'data:', `https://${STORAGE_HOST}${bucketPath()}`, 'https://favcircles.com', 'https://*.favcircles.com']
  };
  const add = fonts.length ? { 'style-src': ['https://fonts.googleapis.com'], 'font-src': ['https://fonts.gstatic.com'] } : {};
  const seen = new Set();
  const out = parts.map((d) => {
    const [name, ...vals] = d.split(/\s+/);
    seen.add(name);
    if (set[name]) return [name, ...set[name]].join(' ');
    if (add[name]) return [name, ...vals, ...add[name].filter((h) => !vals.includes(h))].join(' ');
    return d;
  });
  for (const name of Object.keys(set)) if (!seen.has(name)) out.push([name, ...set[name]].join(' '));
  for (const name of Object.keys(add)) if (!seen.has(name)) out.push([name, "'self'", ...add[name]].join(' '));
  return out.join(';');
}

/** What an assistant needs to know to write a page (returned with the design). */
const guide = () => ({
  blocks: BLOCK_KEYS.map((name) => ({ name, shows: BLOCKS[name], tag: `<fc-block name="${name}"></fc-block>` })),
  allowedTags: TAGS.filter((t) => t !== 'fc-block'),
  rules: [
    'Send the inside of the page only (what goes in <body>): no <html>, <head> or <script>.',
    'Scripts, forms, inputs, buttons, iframes, video and SVG are removed. Online ordering and the waitlist come from their blocks.',
    'Each block goes on the page once. A block with nothing to show (no announcements, waitlist off) leaves nothing behind.',
    'Pictures (<img> and CSS url()) must be the store’s own photos or ones added with add_store_website_image.',
    'CSS goes in "css". @import and @font-face are removed: name Google Fonts in "fonts" (like "Playfair Display:400,700") and use them by family name.',
    'The blocks use these CSS variables, which the design may set on :root: --brand, --ink, --muted, --line, --bg, --card.',
    'The page is as wide as the screen. Design for phones first: most customers open it from a QR code.',
    'A "Powered by FavCircles" footer with the app link is always added at the end.'
  ],
  limits: { htmlKb: MAX_HTML / 1024, cssKb: MAX_CSS / 1024, fonts: MAX_FONTS, title: MAX_TITLE, description: MAX_DESCRIPTION }
});

module.exports = {
  BLOCKS, BLOCK_KEYS, IMAGE_HOSTS, MAX_HTML, MAX_CSS, MAX_FONTS, RESERVED_IDS,
  imageUrlAllowed, cleanCss, cleanHtml, cleanFonts, cleanDesign, fontsHref, fillBlocks, designCsp, guide
};
