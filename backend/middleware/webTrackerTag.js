// backend/middleware/webTrackerTag.js — every HTML page this server sends
// carries our visitor tracker (public/t.js, services/webAnalytics), so a new
// page can't forget it. Wraps res.send: an HTML body gets the script tag
// before </head> (or </body>). Pages sent with res.sendFile (the static
// .html files in public/) carry the tag in the file itself. The admin
// dashboard is never tracked.
const TAG = '<script defer src="/public/t.js"></script>';

/** Pure: the page with the tracker tag added once, or unchanged. */
function withTrackerTag(html) {
  const s = String(html);
  if (s.includes('/public/t.js')) return s;
  if (/<\/head>/i.test(s)) return s.replace(/<\/head>/i, `${TAG}</head>`);
  if (/<\/body>/i.test(s)) return s.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${TAG}</body>`);
  return s;
}

const looksHtml = (res, body) => {
  const type = String(res.get('Content-Type') || '');
  if (type) return /text\/html/i.test(type);
  return /^\s*(<!doctype html|<html)/i.test(body);
};

function webTrackerTag(req, res, next) {
  if (req.method !== 'GET' || /^\/(admin|api)(\/|$)/.test(req.path)) return next();
  const send = res.send.bind(res);
  res.send = (body) => {
    try {
      if (typeof body === 'string' && res.statusCode < 400 && looksHtml(res, body)) body = withTrackerTag(body);
    } catch (e) { /* never break a page over the tracker */ }
    return send(body);
  };
  next();
}

module.exports = { webTrackerTag, withTrackerTag, TAG };
