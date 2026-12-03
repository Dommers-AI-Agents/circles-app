#!/usr/bin/env node
// Builds dist/ for the Firebase Hosting site circles-app-83b67.firebaseapp.com.
// The Firebase web API key is public (it ships in every app build) but is kept
// out of the repo like the Worker's FIREBASE_WEB_API_KEY: it is read from
// backend/.env (FIREBASE_API_KEY, the project's "Browser key") at build time.
const fs = require('fs');
const path = require('path');

const envPath = path.join(__dirname, '../../backend/.env');
const line = fs.readFileSync(envPath, 'utf8').split('\n').find((l) => l.startsWith('FIREBASE_API_KEY='));
const apiKey = line ? line.slice('FIREBASE_API_KEY='.length).trim().replace(/^["']|["']$/g, '') : '';
if (!/^AIza[0-9A-Za-z_-]{35}$/.test(apiKey)) {
  console.error('FIREBASE_API_KEY missing or malformed in backend/.env');
  process.exit(1);
}
const dist = path.join(__dirname, 'dist');
fs.mkdirSync(dist, { recursive: true });
const page = fs.readFileSync(path.join(__dirname, 'src/mcp-signin.html'), 'utf8').replace('__FIREBASE_API_KEY__', apiKey);
fs.writeFileSync(path.join(dist, 'mcp-signin.html'), page);
fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><meta charset="utf-8"><title>FavCircles</title><meta http-equiv="refresh" content="0;url=https://favcircles.com">');
console.log('built dist/mcp-signin.html');
