// config/webAppHost.js — where FavCircles in a browser lives. One source for
// every link, redirect, CORS origin and analytics label (Wes, 2026-12-19:
// "i like 'my'"). It moved from app.favcircles.com, which now forwards here
// so links in old emails and posts still open.
const WEB_APP_HOST = 'my.favcircles.com';
const WEB_APP_URL = `https://${WEB_APP_HOST}`;

/** Former addresses: their screens forward to WEB_APP_HOST (routes/webAppRoutes). */
const LEGACY_WEB_APP_HOSTS = ['app.favcircles.com'];

/** Every address the web app has had, for analytics and CORS. */
const ALL_WEB_APP_HOSTS = [WEB_APP_HOST, ...LEGACY_WEB_APP_HOSTS];

module.exports = { WEB_APP_HOST, WEB_APP_URL, LEGACY_WEB_APP_HOSTS, ALL_WEB_APP_HOSTS };
