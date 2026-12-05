// backend/utils/secretBox.js — encrypts a secret before it's stored in
// Firestore (a store's POS access token can take payments on its account,
// so it never sits there in the clear). AES-256-GCM with a key from the
// environment: POS_TOKEN_KEY, 32 bytes as base64. A sealed value is
// "v1:<iv>:<tag>:<ciphertext>", all base64; a wrong key or a changed value
// fails to open rather than returning garbage.
const crypto = require('crypto');

const VERSION = 'v1';

function keyFrom(env = process.env) {
  const raw = env.POS_TOKEN_KEY;
  if (!raw) throw new Error('POS_TOKEN_KEY is not configured');
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('POS_TOKEN_KEY must be 32 bytes (base64)');
  return key;
}

const isConfigured = (env = process.env) => {
  try { keyFrom(env); return true; } catch (e) { return false; }
};

function seal(plain, { env = process.env } = {}) {
  if (plain == null) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFrom(env), iv);
  const body = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return [VERSION, iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join(':');
}

function open(sealed, { env = process.env } = {}) {
  if (sealed == null) return null;
  const [version, iv, tag, body] = String(sealed).split(':');
  if (version !== VERSION || !iv || !tag || body == null) throw new Error('secretBox: not a sealed value');
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyFrom(env), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8');
}

module.exports = { seal, open, isConfigured };
