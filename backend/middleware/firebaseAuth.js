// backend/middleware/firebaseAuth.js
const jwt = require('jsonwebtoken');
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS, serializeDoc } = require('../models/FirestoreModels');
const { normalizeUserId, logNormalization } = require('../services/idService');

const db = getFirestore();

// Passive activity tracking: stamp users.lastActive on authenticated traffic,
// at most once per throttle window per instance. Fire-and-forget — must never
// add latency or fail a request. (Firebase Auth's lastSignInTime is useless
// here because the app mints its own long-lived JWTs.)
const LAST_ACTIVE_THROTTLE_MS = 15 * 60 * 1000;
const lastActiveStamps = new Map(); // uid -> ms of last stamp (per instance)

const stampLastActive = (userId) => {
  const now = Date.now();
  const last = lastActiveStamps.get(userId) || 0;
  if (now - last < LAST_ACTIVE_THROTTLE_MS) return;
  lastActiveStamps.set(userId, now);
  db.collection(COLLECTIONS.USERS).doc(userId)
    .update({ lastActive: new Date().toISOString() })
    .catch((error) => console.error('⚠️ lastActive stamp failed:', error.message));
};

// Short-TTL per-instance cache of resolved user identity, so read traffic
// doesn't pay a Firestore read to rehydrate req.user on every request. Only
// served for GET: any mutating request reads fresh (and refreshes the cache),
// so a write never acts on — or returns — stale user state.
const { healUserSearchFields } = require('../services/userSearchService');
const USER_CACHE_TTL_MS = 20 * 1000;
const userCache = new Map(); // decoded.uid -> { userData, finalUserId, expires }

// Entitlement writes (subscription verify, webhooks) must be visible to the
// very next GET — a freshly paying owner otherwise sees "locked" dashboards
// for up to TTL seconds. Callers pass the uid they wrote for; we drop every
// cache entry that resolved to that user (alt ids share a finalUserId).
exports.invalidateUserCache = (userId) => {
  if (!userId) return;
  userCache.delete(userId);
  for (const [key, entry] of userCache) {
    if (entry.finalUserId === userId) userCache.delete(key);
  }
};

// The profile fields handlers read (displayName, following, blocks, …) come
// from the user doc, but the IDENTITY fields are set last so nothing stored
// on the doc (a stray `uid` or `id`) can override who authenticated.
// `req.user.uid` is the one id to use; `id` mirrors it for older readers.
const buildReqUser = (decoded, userData, finalUserId) => ({
  ...userData,
  uid: finalUserId,
  id: finalUserId,
  firebaseDocId: finalUserId,
  originalUid: decoded.uid,
  // Only the account's own stored address. A token's email claim is whatever
  // was typed at sign-in, and filling a gap with it let an account with no
  // email pass as the owner of any address (security audit 2026-12-17)
  email: userData.email
});

// A session minted before the account's sessionsValidAfter is void: set when
// someone proves they own the email of an account made without proof (an
// App Clip instant sign-up), so whoever made it can't keep a way in
// (services/emailCodeService.claimForVerifiedOwner).
const { sessionRevoked, tokenMatchesAccount } = require('../services/sessionToken');
const revokedResponse = (res) => res.status(401).json({
  success: false, code: 'session_revoked', message: 'Please sign in again.'
});

// Protect routes - require valid JWT token
exports.protect = async (req, res, next) => {
  try {
    let token;

    // Get token from header
    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
      token = req.headers.authorization.split(' ')[1];
    }

    // Make sure token exists
    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized to access this route'
      });
    }

    try {
      // Verify token
      const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
      // A purpose-scoped token (e.g. the Swarm import `state`) is signed with
      // the same secret but is not a session (security audit 2026-10-01)
      if (decoded.purpose) {
        return res.status(401).json({ success: false, message: 'Not authorized, token failed' });
      }

      // Normalize the user ID using our centralized service
      const normalizedUid = normalizeUserId(decoded.uid);
      logNormalization('Auth Middleware', decoded.uid, normalizedUid);

      // Fast path: serve cached identity for read-only requests
      if (req.method === 'GET') {
        const cached = userCache.get(decoded.uid);
        if (cached && cached.expires > Date.now()) {
          if (cached.userData.banned === true) {
            return res.status(403).json({
              success: false, code: 'account_banned',
              message: 'This account has been suspended for violating our community guidelines. Contact support@favcircles.com to appeal.'
            });
          }
          if (sessionRevoked(decoded, cached.userData)) return revokedResponse(res);
          req.user = buildReqUser(decoded, cached.userData, cached.finalUserId);
          stampLastActive(cached.finalUserId);
          return next();
        }
      }

      // Get user from Firestore - try normalized ID first
      let userDoc = null;
      let actualUserId = null;

      userDoc = await db.collection(COLLECTIONS.USERS).doc(normalizedUid).get();

      if (userDoc.exists) {
        actualUserId = normalizedUid;
      } else if (normalizedUid !== decoded.uid) {
        // If not found with normalized ID and original was different, try original
        const originalDoc = await db.collection(COLLECTIONS.USERS).doc(decoded.uid).get();
        if (originalDoc.exists) {
          userDoc = originalDoc;
          actualUserId = decoded.uid;
          console.log(`⚠️ AUTH MIDDLEWARE: User found with complex ID ${decoded.uid}, migration needed`);
        }
      }

      // Still not found: an old spelling of the id. The account holding the
      // token's email answers ONLY if the token's uid is one of that
      // account's own keys; the email alone proves nothing (a deleted
      // account's token must not become the address's next owner)
      if (!userDoc || !userDoc.exists) {
        if (decoded.email) {
          const normalizedEmail = String(decoded.email).toLowerCase().trim();
          const usersWithEmail = await db.collection(COLLECTIONS.USERS)
            .where('email', '==', normalizedEmail)
            .limit(1)
            .get();
          if (!usersWithEmail.empty && tokenMatchesAccount(decoded.uid, usersWithEmail.docs[0].id, usersWithEmail.docs[0].data())) {
            userDoc = usersWithEmail.docs[0];
            actualUserId = userDoc.id;
          } else if (!usersWithEmail.empty) {
            // A token for an account that is gone, whose email now belongs to
            // someone else: the takeover this rule closed
            require('../services/securityWatch').note('stale_token_email', {
              req, email: normalizedEmail, detail: { tokenUid: decoded.uid, accountNow: usersWithEmail.docs[0].id, issued: decoded.iat ? new Date(decoded.iat * 1000).toISOString() : null }
            });
          }
        }
      }

      if (!userDoc || !userDoc.exists) {
        console.error(`❌ User not found in auth middleware. Tried normalized UID: ${normalizedUid}, original: ${decoded.uid}, email: ${decoded.email}`);
        return res.status(401).json({
          success: false,
          message: 'User no longer exists'
        });
      }

      // A merged account answers as its survivor: a phone still holding the
      // folded account's token keeps working, as the person it now is.
      if (userDoc.data().mergedInto) {
        const survivor = await db.collection(COLLECTIONS.USERS).doc(userDoc.data().mergedInto).get();
        if (survivor.exists) {
          console.log(`🔀 AUTH MIDDLEWARE: ${actualUserId} was merged into ${survivor.id}`);
          userDoc = survivor;
          actualUserId = survivor.id;
        }
      }

      // Add user to request object with normalized ID
      const userData = serializeDoc(userDoc);
      const finalUserId = actualUserId; // the users doc id: the person's one key

      // Banned accounts are locked out everywhere, with an appeal path
      if (userData.banned === true) {
        return res.status(403).json({
          success: false, code: 'account_banned',
          message: 'This account has been suspended for violating our community guidelines. Contact support@favcircles.com to appeal.'
        });
      }

      if (sessionRevoked(decoded, userData)) return revokedResponse(res);
      userCache.set(decoded.uid, { userData, finalUserId, expires: Date.now() + USER_CACHE_TTL_MS });
      req.user = buildReqUser(decoded, userData, finalUserId);
      stampLastActive(finalUserId);
      // Renamed through some path that didn't restamp the search tokens (or
      // never had them): fix it now, off the request path
      healUserSearchFields(finalUserId, userData);
      next();
    } catch (error) {
      console.error('❌ AUTH MIDDLEWARE: Token verification failed:', error);
      console.error('❌ AUTH MIDDLEWARE: Error type:', error.name);
      console.error('❌ AUTH MIDDLEWARE: Error message:', error.message);
      return res.status(401).json({
        success: false,
        message: 'Not authorized to access this route'
      });
    }
  } catch (error) {
    console.error('❌ AUTH MIDDLEWARE: General auth middleware error:', error);
    console.error('❌ AUTH MIDDLEWARE: Error stack:', error.stack);
    return res.status(500).json({
      success: false,
      message: 'Server error in authentication'
    });
  }
};

// Grant access to specific roles (if needed in the future)
// Signed in when the caller sent a token, anonymous otherwise — for pages a
// share link opens, where a follower of a private profile still gets in.
exports.optionalProtect = (req, res, next) =>
  (req.headers.authorization ? exports.protect(req, res, next) : next());

exports.authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized to access this route'
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `User role ${req.user.role} is not authorized to access this route`
      });
    }

    next();
  };
};