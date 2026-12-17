// What search engines and AI assistants read about favcircles.com besides the
// words on the page (Wes, 2026-12-17: a friend's ChatGPT didn't know
// FavCircles; "do everything you can" on AI discoverability).
// build-site-chrome.js stamps these into every page:
//   - JSON-LD (schema.org): the app, the company and the site on the home
//     page; an FAQPage on faq.html built FROM the page's own <details>, so the
//     answers can never drift from what a visitor reads.
//   - Open Graph tags on any page that has none, from its <title>,
//     description and canonical link.

const SITE = 'https://favcircles.com';
const APP_STORE = 'https://apps.apple.com/us/app/favcircles/id6746807095';
const WEB_APP = 'https://app.favcircles.com';

const APP = {
  '@type': 'MobileApplication',
  '@id': `${SITE}/#app`,
  name: 'FavCircles',
  url: `${SITE}/`,
  description:
    "FavCircles is a free iPhone app for saving the places you love to your own map, organizing them into circles you name, and seeing your friends' and family's favorite places instead of strangers' reviews. It also has Moments (short videos and photos from places), the Locals tab (nearby specials and events), free Widgets and local store Rewards.",
  operatingSystem: 'iOS',
  applicationCategory: 'LifestyleApplication',
  downloadUrl: APP_STORE,
  installUrl: APP_STORE,
  image: `${SITE}/app-icon.png`,
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  featureList: [
    'Your own map of favorite places',
    'Circles: collections of places you name and organize yourself',
    "Your friends' and family's maps of their favorite places",
    'Privacy per circle and per place: Public, Connections, Inner Circle or Private',
    'Free import from Google Maps, Mapstr and Swarm/Foursquare',
    'Moments: short videos and photos from places',
    'Locals: nearby specials and events',
    'Free widgets for everyday life',
    'Loyalty points at local stores, with Apple Wallet cards',
    'Works with ChatGPT, Claude and Grok through an MCP connector'
  ],
  publisher: { '@id': `${SITE}/#org` }
};

const ORG = {
  '@type': 'Organization',
  '@id': `${SITE}/#org`,
  name: 'FavCircles',
  url: `${SITE}/`,
  logo: `${SITE}/app-icon.png`,
  email: 'wesley@favcircles.com',
  sameAs: [APP_STORE, WEB_APP]
};

const WEBSITE = { '@type': 'WebSite', '@id': `${SITE}/#site`, name: 'FavCircles', url: `${SITE}/`, publisher: { '@id': `${SITE}/#org` } };

const decode = (s) => s
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&rarr;/g, '→').replace(/&mdash;/g, '—')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const text = (html) => decode(String(html).replace(/<li[^>]*>/g, ' • ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').replace(/\s+([,.;:!?)])/g, '$1').replace(/\(\s+/g, '(').trim();

/// Every <details><summary>Q</summary>A</details> on the page, as FAQPage
function faqPage(html) {
  const items = [];
  const re = /<details[^>]*>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g;
  let m;
  while ((m = re.exec(html))) {
    const q = text(m[1]);
    const a = text(m[2]);
    if (q && a) items.push({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } });
  }
  return items.length ? { '@type': 'FAQPage', mainEntity: items } : null;
}

/// The JSON-LD graph for a page (file name relative to the site root), or null
function graphFor(name, html) {
  const graph = [];
  if (name === 'index.html') graph.push(APP, ORG, WEBSITE);
  if (name === 'faq.html') { const f = faqPage(html); if (f) graph.push(f); }
  return graph.length ? { '@context': 'https://schema.org', '@graph': graph } : null;
}

const LD_RE = /\s*<script type="application\/ld\+json" data-site-ld>[\s\S]*?<\/script>/;

/// The page with its site JSON-LD written (or replaced) before </head>
function withStructuredData(name, html) {
  const g = graphFor(name, html);
  let s = String(html).replace(LD_RE, '');
  if (!g) return s;
  const json = JSON.stringify(g).replace(/</g, '\\u003c');
  JSON.parse(json); // never stamp a block that doesn't parse
  return s.replace('</head>', `    <script type="application/ld+json" data-site-ld>${json}</script>\n</head>`);
}

const attr = (html, re) => { const m = html.match(re); return m ? m[1] : null; };
const escAttr = (s) => String(s).replace(/&(?!amp;|quot;|lt;|gt;|#)/g, '&amp;').replace(/"/g, '&quot;');

/// Open Graph + Twitter tags for a page that has none
function withOpenGraph(html) {
  const s = String(html);
  if (s.includes('property="og:title"')) return s;
  const title = attr(s, /<title>([^<]*)<\/title>/);
  const desc = attr(s, /<meta name="description" content="([^"]*)"/);
  const url = attr(s, /<link rel="canonical" href="([^"]*)"/);
  if (!title || !url) return s;
  const tags = [
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="FavCircles">',
    `<meta property="og:title" content="${escAttr(title)}">`,
    desc ? `<meta property="og:description" content="${desc}">` : null,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${SITE}/app-icon.png">`,
    '<meta name="twitter:card" content="summary">'
  ].filter(Boolean).map((t) => `    ${t}`).join('\n');
  return s.replace(/(<link rel="canonical"[^>]*>)/, `$1\n${tags}`);
}

module.exports = { withStructuredData, withOpenGraph, faqPage, graphFor };
