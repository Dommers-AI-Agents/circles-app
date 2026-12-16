// backend/services/mcpConnectCodes.js
//
// "Set it up by chatting" (Wes, 2026-12-15: an AI chat tool may be the easiest
// way to introduce a store owner to FavCircles and set up their store, website,
// ordering and menu). Claude and ChatGPT make the owner approve the FavCircles
// connector on our sign-in page (mcp.favcircles.com/authorize); this lets the
// app hand them a short code instead of a password: the app mints it for the
// signed-in person, the sign-in page trades it for that account once.
//
// A code is 6 easy-to-read characters, lives 15 minutes, works once. The
// connector Worker redeems it with a shared key (MCP_CONNECT_KEY), never the
// browser.

const crypto = require('crypto');
const { getFirestore } = require('../config/firebase');
const { ServiceError } = require('../utils/serviceError');

const COLLECTION = 'mcpConnectCodes';
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const LENGTH = 6;
const LIFETIME_MS = 15 * 60 * 1000;
const MAX_TRIES = 5;

const normalize = (raw) => {
  const code = String(raw || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  return code.length === LENGTH && [...code].every((c) => ALPHABET.includes(c)) ? code : null;
};

const randomCode = () => Array.from(crypto.randomBytes(LENGTH), (b) => ALPHABET[b % ALPHABET.length]).join('');

class McpConnectCodes {
  constructor({ db, now } = {}) {
    this._db = db;
    this._now = now || (() => Date.now());
  }

  get col() { return (this._db || getFirestore()).collection(COLLECTION); }

  /**
   * A code for `user` (req.user). `venueId`: the store they're setting up,
   * noted on the store (`ownerSetup.aiAt`) so the tour and chat paths can be
   * compared; `app`: 'claude' | 'chatgpt' | 'grok'.
   */
  async mint(user, { venueId = null, app = null } = {}) {
    if (!user || !user.uid) throw new ServiceError(401, 'unauthorized', 'Sign in first');
    const nowMs = this._now();
    for (let i = 0; i < MAX_TRIES; i += 1) {
      const code = randomCode();
      const ref = this.col.doc(code);
      const created = await (this._db || getFirestore()).runTransaction(async (tx) => {
        const doc = await tx.get(ref);
        if (doc.exists && Date.parse(doc.data().expiresAt) > nowMs) return false;
        tx.set(ref, {
          userId: String(user.uid),
          email: user.email || null,
          venueId: venueId ? String(venueId) : null,
          app: ['claude', 'chatgpt', 'grok'].includes(app) ? app : null,
          createdAt: new Date(nowMs).toISOString(),
          expiresAt: new Date(nowMs + LIFETIME_MS).toISOString(),
          usedAt: null
        });
        return true;
      });
      if (created) {
        if (venueId) this.noteSetupPath(String(venueId), user.uid, app);
        return { code, expiresAt: new Date(nowMs + LIFETIME_MS).toISOString() };
      }
    }
    throw new ServiceError(503, 'code_unavailable', 'Could not make a code. Try again.');
  }

  /** The store's "set up by chatting" mark, only for its own team. Never blocks the code. */
  noteSetupPath(venueId, uid, app) {
    const db = this._db || getFirestore();
    const { isVenueTeamMember } = require('./venueHelpers');
    db.collection('stickerVenues').doc(venueId).get().then((doc) => {
      if (!doc.exists || !isVenueTeamMember(doc.data(), uid)) return null;
      return doc.ref.update({ 'ownerSetup.aiAt': new Date(this._now()).toISOString(), 'ownerSetup.aiApp': app || null });
    }).catch((error) => console.warn('[mcp-connect] setup path:', error.message));
  }

  /** The account behind a live, unused code, and the code is spent. Null otherwise. */
  async redeem(raw) {
    const code = normalize(raw);
    if (!code) return null;
    const ref = this.col.doc(code);
    const nowMs = this._now();
    return (this._db || getFirestore()).runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      if (!doc.exists) return null;
      const data = doc.data();
      if (data.usedAt || Date.parse(data.expiresAt) <= nowMs) return null;
      tx.update(ref, { usedAt: new Date(nowMs).toISOString() });
      return { userId: data.userId, email: data.email || null, venueId: data.venueId || null };
    });
  }
}

const service = new McpConnectCodes();
module.exports = service;
module.exports.McpConnectCodes = McpConnectCodes;
module.exports.normalize = normalize;
module.exports.LIFETIME_MS = LIFETIME_MS;
