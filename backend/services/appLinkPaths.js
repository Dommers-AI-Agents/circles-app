// backend/services/appLinkPaths.js — the paths on our host the iOS app opens
// itself (Universal Links), read from the one list Apple gets
// (public/apple-app-site-association), so nothing keeps a second copy.
// Used by email click tracking: a link to one of these goes through /e/a,
// which the app claims too, instead of /e/c, which it doesn't (Wes,
// 2026-12-14: an email's "View Connection" opened a web page, not the app).
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'public', 'apple-app-site-association');
let cached = null;

/** The app's paths, as Apple reads them ("/app/*", "/user/*", "/daily-summary"). */
function appPaths() {
  if (cached) return cached;
  try {
    const aasa = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    cached = [...new Set((aasa.applinks.details || []).flatMap((d) => d.paths || []))];
  } catch (e) {
    cached = [];
  }
  return cached;
}

const toRegex = (p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);

/** Pure for a given list: does the app open this path? */
function opensInApp(urlPath, paths = appPaths()) {
  const clean = String(urlPath || '').split('?')[0] || '/';
  return paths.some((p) => toRegex(p).test(clean));
}

module.exports = { appPaths, opensInApp };
