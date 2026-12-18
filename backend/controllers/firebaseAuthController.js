// backend/controllers/firebaseAuthController.js
const { getFirestore, getAuth } = require('../config/firebase');
const { sendServiceError } = require('../utils/serviceError');
const { maskEmail } = require('../utils/text');
const { COLLECTIONS, createUser, serializeDoc } = require('../models/FirestoreModels');
const jwt = require('jsonwebtoken');
const { normalizeUserId, logNormalization } = require('../services/idService');
const OnboardingService = require('../services/onboardingService');
const { firebaseApiKey } = require('../config/config');
const { finishNewAccount } = require('../services/newAccountService');

const db = getFirestore();
const auth = getAuth();

// Session tokens are minted in services/sessionToken.js (shared with the
// account merge); re-exported here for passkeyController.
const { mintSessionToken, getTokenExpiresInSeconds } = require('../services/sessionToken');
exports.mintSessionToken = mintSessionToken;
exports.getTokenExpiresInSeconds = getTokenExpiresInSeconds;

// Zipcode → city/state resolution lives in services/zipcodeService (shared
// with profile updates so zipcode and location can never disagree)
const { geocodeZipcode } = require('../services/zipcodeService');
const { clientFromRequest } = require('../utils/appVersion');

// Helper function to exchange LinkedIn authorization code for access token
async function exchangeLinkedInCode(code) {
  const clientId = process.env.LINKEDIN_CLIENT_ID;
  const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
  const redirectUri = 'com.favcircles.circles://linkedin-callback';
  
  if (!clientId || !clientSecret) {
    throw new Error('LinkedIn OAuth credentials not configured');
  }
  
  const params = new URLSearchParams({
    grant_type: 'authorization_code',
    code: code,
    redirect_uri: redirectUri,
    client_id: clientId,
    client_secret: clientSecret
  });
  
  const response = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: params.toString()
  });
  
  const data = await response.json();
  
  if (!response.ok || !data.access_token) {
    throw new Error('Failed to exchange LinkedIn authorization code');
  }
  
  return data.access_token;
}

// Provider token checks (Apple signature/audience, Google aud)
// and which email may match an existing account: services/socialIdentity.
const socialIdentity = require('../services/socialIdentity');
const verifyAppleToken = (idToken) => socialIdentity.verifyAppleToken(idToken);

// @desc    Firebase authentication (Google Sign-In and Apple Sign-In from iOS)
// @route   POST /api/auth/firebase
// @access  Public
exports.firebaseAuth = async (req, res, next) => {
  try {
    const { idToken, name: providedName, picture: providedPicture } = req.body;

    if (!idToken) {
      return res.status(400).json({
        success: false,
        message: 'ID token is required'
      });
    }

    let uid, email, name, picture;
    let provider = 'unknown';
    
    console.log('🖼️ Profile data from client - providedPicture:', providedPicture ? 'provided' : 'not provided');

    // Try Firebase ID token first
    try {
      const decodedToken = await auth.verifyIdToken(idToken);
      uid = decodedToken.uid;
      // Only an address Firebase verified may find an existing account —
      // anyone can create an unverified Firebase user with someone's email
      email = socialIdentity.firebaseVerifiedEmail(decodedToken);
      name = decodedToken.name;
      picture = decodedToken.picture;
      provider = 'firebase';
      console.log('✅ Firebase ID token verified successfully');
    } catch (firebaseError) {
      console.log('⚠️ Firebase token failed, trying other providers...');
      
      // Try Apple Sign-In
      try {
        const appleData = await verifyAppleToken(idToken);
        uid = appleData.uid;
        // The token's (signed, verified) email — never the request body's
        email = appleData.email;
        name = providedName || appleData.name || 'Apple User';
        picture = appleData.picture;
        provider = 'apple';
        console.log('✅ Apple ID token verified successfully');
      } catch (appleError) {
        console.log('⚠️ Apple token failed:', appleError.message);
        
        // Facebook sign-in was retired (Wes, 2026-10-01: no Facebook API use)
          // Try LinkedIn token verification
          try {
            // Only an authorization code, exchanged with OUR app's secret. A
            // ready-made access token could have been issued to any other
            // LinkedIn app, and its email would sign that app's owner into
            // the matching account here (security audit 2026-12-17)
            const accessToken = await exchangeLinkedInCode(idToken);
            if (!accessToken) throw new Error('LinkedIn code exchange failed');
            
            const linkedInHeaders = {
              'Authorization': `Bearer ${accessToken}`
            };
            
            // Get basic profile
            const profileResponse = await fetch('https://api.linkedin.com/v2/me', { headers: linkedInHeaders });
            const profileData = await profileResponse.json();
            
            if (profileResponse.ok && profileData.id) {
              uid = `linkedin_${profileData.id}`;
              const firstName = profileData.localizedFirstName || '';
              const lastName = profileData.localizedLastName || '';
              name = providedName || `${firstName} ${lastName}`.trim() || 'LinkedIn User';
              
              // LinkedIn's own record of the email — never the request body's
              try {
                const emailResponse = await fetch('https://api.linkedin.com/v2/emailAddress?q=members&projection=(elements*(handle~))', { headers: linkedInHeaders });
                const emailData = await emailResponse.json();
                if (emailData.elements && emailData.elements[0]) {
                  email = emailData.elements[0]['handle~'].emailAddress;
                }
              } catch (emailError) {
                console.log('⚠️ Failed to fetch LinkedIn email:', emailError.message);
              }
              
              provider = 'linkedin';
              console.log('✅ LinkedIn token verified successfully');
            } else {
              throw new Error('Invalid LinkedIn token');
            }
          } catch (linkedInError) {
            console.log('⚠️ LinkedIn token failed:', linkedInError.message);
            console.log('⚠️ Trying Google OAuth...');
            
            // Fallback: Try to verify as Google OAuth token
            try {
              // Verify Google OAuth token directly
              const response = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${idToken}`);
              const tokenInfo = await response.json();
              
              // Issued to OUR client id (a token for any other app used to pass)
              const google = response.ok ? socialIdentity.acceptGoogleTokenInfo(tokenInfo) : null;
              if (google) {
                uid = google.uid; // Google user ID - use as-is, don't modify
                email = google.email;
                name = google.name;
                picture = google.picture;
                provider = 'google';
                console.log('✅ Google OAuth token verified successfully');
                console.log(`📝 Google user ID (sub): ${uid}`);
              } else {
                throw new Error('Invalid Google token');
              }
            } catch (googleError) {
              console.error('All token verification methods failed:');
              console.error('Firebase error:', firebaseError.message);
              console.error('Apple error:', appleError.message);
              console.error('LinkedIn error:', linkedInError.message);
              console.error('Google error:', googleError.message);
              return res.status(401).json({
                success: false,
                message: 'Invalid authentication token'
              });
            }
          }
      }
    }

    // Prioritize client-provided picture over token-extracted picture
    if (providedPicture) {
      console.log('🖼️ Using client-provided picture over token picture');
      picture = providedPicture;
    }
    
    console.log('🖼️ Final picture URL:', picture ? 'set' : 'not set');

    // Normalize email to prevent duplicates
    if (email) {
      email = email.toLowerCase().trim();
      console.log(`📧 Social auth with normalized email: ${maskEmail(email)}, provider: ${provider}`);
      
      // Private relay emails are ALLOWED (policy reversed 2026-08-06):
      // favcircles.com is registered in the Apple Developer portal for
      // Sign in with Apple Email Communication (SPF verified), so mail from
      // our domain forwards through Apple's relay. Blocking Hide-My-Email
      // sign-ins was also an App Review risk. Duplicate-account risk is
      // handled by provider-uid matching + the account-merge tooling.
      if (email.includes('@privaterelay.appleid.com')) {
        console.log(`📧 Private relay sign-in: ${maskEmail(email)}`);
      }
    }

    // Check if user exists by email first (for account merging)
    let user;
    let userRef;
    let existingUserId = null;
    // Function-scoped: the response builder needs this in EVERY branch. The
    // old `result.isNew` read crashed the email-merge path with a
    // ReferenceError (result is block-scoped to the provider-ID branch) —
    // exactly what App Review hit signing in with Apple, 2026-08-20.
    let isNewSocialUser = false;
    
    if (email) {
      // Query for existing user by email (primary or alternate)
      const usersWithEmail = await db.collection(COLLECTIONS.USERS)
        .where('email', '==', email)
        .limit(1)
        .get();
      
      // Also check alternate emails
      let usersWithAlternateEmail;
      if (usersWithEmail.empty) {
        usersWithAlternateEmail = await db.collection(COLLECTIONS.USERS)
          .where('alternateEmails', 'array-contains', email)
          .limit(1)
          .get();
      }
      
      if (!usersWithEmail.empty || (!usersWithAlternateEmail?.empty)) {
        // User with this email exists - use their account
        const existingUserDoc = !usersWithEmail.empty ? usersWithEmail.docs[0] : usersWithAlternateEmail.docs[0];
        existingUserId = existingUserDoc.id;
        userRef = existingUserDoc.ref;
        console.log(`Found existing user with email ${maskEmail(email)}, merging accounts. Existing ID: ${existingUserId}, Provider ID: ${uid}`);
        
        // Update user with new provider info
        const updateData = {
          updatedAt: new Date().toISOString()
        };
        
        // Track linked providers
        const existingUser = serializeDoc(existingUserDoc);
        // Before this sign-in is added to the account: was the address ever proved? (security watchdog)
        require('../services/emailProof').noteProofOnUnprovenAccount({ req, userId: existingUserId, user: existingUser, provedBy: provider });
        const linkedProviders = existingUser.linkedProviders || {};
        linkedProviders[provider] = uid;
        updateData.linkedProviders = linkedProviders;
        // Only a provider-verified email gets here (see above). If this
        // account was an instant sign-up nobody confirmed, this person just
        // proved they own the address: confirm it and void the sessions made
        // before, so whoever created it can't keep a way in
        const ownerClaim = require('../services/emailCodeService').claimForVerifiedOwner(existingUser);
        Object.assign(updateData, ownerClaim);
        
        // Handle alternate emails - especially for Apple Sign In with private relay
        if (provider === 'apple' && email) {
          const alternateEmails = existingUser.alternateEmails || [];
          
          // If current email is real and we're signing in with private relay, store private relay as alternate
          if (!email.includes('@privaterelay.appleid.com') && existingUser.email && existingUser.email.includes('@privaterelay.appleid.com')) {
            if (!alternateEmails.includes(existingUser.email)) {
              alternateEmails.push(existingUser.email);
              updateData.alternateEmails = alternateEmails;
              updateData.email = email; // Update primary to real email
            }
          }
        }
        
        // Only update name if user doesn't have one set
        if (name && !existingUser.displayName) {
          updateData.displayName = name;
        }
        
        // Update profile picture if we have a new one from provider
        // BUT only if user doesn't have a custom uploaded one
        if (picture) {
          const hasCustomProfilePic = existingUser.hasCustomProfilePicture || 
            (existingUser.profilePicture && 
             (existingUser.profilePicture.includes('firebasestorage.googleapis.com') ||
              (!existingUser.profilePicture.includes('googleusercontent.com') && 
               !existingUser.profilePicture.includes('gstatic.com') &&
               !existingUser.profilePicture.includes('facebook.com') &&
               !existingUser.profilePicture.includes('apple.com'))));
          
          if (!hasCustomProfilePic) {
            console.log('🖼️ Updating profile picture from provider (no custom image)');
            updateData.profilePicture = picture;
          } else {
            console.log('🖼️ Keeping custom uploaded profile picture, ignoring provider image');
          }
        }
        
        await userRef.update(updateData);
        // ...nor a passkey or password they put on it (services/emailProof);
        // after the cut-off is written, so an open session can't add one in between
        if (ownerClaim.sessionsValidAfter) {
          await require('../services/emailProof').dropCredentialsMadeWithoutProof({ db, auth }, existingUserId, existingUser);
        }
        user = serializeDoc(await userRef.get());
      }
    }

    // If no email match, look the account up by provider identity.
    // linkedProviders stores each provider's sub on every sign-in, so a
    // returning user matches even when the provider reports no email (Apple
    // after first consent) or a different email than the one on file — and a
    // merged account stays reachable from every linked sign-in method.
    if (!user) {
      const providerQuery = await db.collection(COLLECTIONS.USERS)
        .where(`linkedProviders.${provider}`, '==', uid)
        .limit(1)
        .get();

      if (!providerQuery.empty) {
        const existingUserDoc = providerQuery.docs[0];
        existingUserId = existingUserDoc.id;
        userRef = existingUserDoc.ref;
        console.log(`Found existing user by linkedProviders.${provider}: ${existingUserId}`);

        const existingUser = serializeDoc(existingUserDoc);
        const updateData = {
          updatedAt: new Date().toISOString()
        };

        // Union the incoming email so future email lookups from this
        // provider's address also match
        if (email && existingUser.email !== email) {
          const alternateEmails = existingUser.alternateEmails || [];
          if (!alternateEmails.includes(email)) {
            updateData.alternateEmails = [...alternateEmails, email];
          }
        }

        // Only update name if user doesn't have one set
        if (name && !existingUser.displayName) {
          updateData.displayName = name;
        }

        await userRef.update(updateData);
        user = serializeDoc(await userRef.get());
      }
    }

    // If no existing user found by email or provider identity, check by provider-derived doc id
    if (!user) {
      // Parse the UID to get the simple format if it's complex
      let simpleUid = uid;
      if (uid.includes('.')) {
        const parts = uid.split('.');
        if (parts.length >= 2) {
          simpleUid = parts[1]; // Use the middle part as the simple UID
          console.log(`🔄 Parsed complex UID ${uid} to simple UID ${simpleUid}`);
        }
      }
      
      console.log(`🔍 Checking for user by provider ID: ${simpleUid}`);
      
      // Use transaction to prevent race conditions
      const result = await db.runTransaction(async (transaction) => {
        // First try with simple UID
        userRef = db.collection(COLLECTIONS.USERS).doc(simpleUid);
        let userDoc = await transaction.get(userRef);
        
        // If not found with simple UID, try with complex UID (for existing users)
        if (!userDoc.exists && simpleUid !== uid) {
          console.log(`🔍 Not found with simple UID, trying complex UID: ${uid}`);
          userRef = db.collection(COLLECTIONS.USERS).doc(uid);
          userDoc = await transaction.get(userRef);
        }
        
        // A first sign-in racing itself (double tap) finds the account the
        // other request just created by its provider identity
        if (!userDoc.exists) {
          const providerQuery = await transaction.get(
            db.collection(COLLECTIONS.USERS)
              .where(`linkedProviders.${provider}`, '==', uid)
              .limit(1)
          );
          if (!providerQuery.empty) {
            userDoc = providerQuery.docs[0];
            userRef = userDoc.ref;
          }
        }

        // Also check for existing user by email one more time inside transaction
        if (!userDoc.exists && email) {
          const emailQuery = await transaction.get(
            db.collection(COLLECTIONS.USERS)
              .where('email', '==', email)
              .limit(1)
          );
          
          if (!emailQuery.empty) {
            // Found by email - use that user instead
            userDoc = emailQuery.docs[0];
            userRef = userDoc.ref;
            console.log(`Found existing user by email during transaction: ${maskEmail(email)}`);
          }
        }
        
        if (userDoc.exists) {
          // Existing user - update within transaction
          const updateData = {
            updatedAt: new Date().toISOString()
          };
          
          const existingUser = serializeDoc(userDoc);
          
          // Update linked providers
          const linkedProviders = existingUser.linkedProviders || {};
          linkedProviders[provider] = uid;
          updateData.linkedProviders = linkedProviders;
          
          // Only update name if user doesn't have one set
          if (name && !existingUser.displayName) {
            updateData.displayName = name;
          }
          
          // Update profile picture if we have a new one from provider
          // BUT only if user doesn't have a custom uploaded one
          if (picture) {
            // Check if user has a custom profile picture (uploaded, not from provider)
            const hasCustomProfilePic = existingUser.hasCustomProfilePicture || 
              (existingUser.profilePicture && 
               (existingUser.profilePicture.includes('firebasestorage.googleapis.com') ||
                (!existingUser.profilePicture.includes('googleusercontent.com') && 
                 !existingUser.profilePicture.includes('gstatic.com') &&
                 !existingUser.profilePicture.includes('facebook.com') &&
                 !existingUser.profilePicture.includes('apple.com'))));
            
            if (!hasCustomProfilePic) {
              console.log('🖼️ Updating profile picture from provider (no custom image)');
              updateData.profilePicture = picture;
            } else {
              console.log('🖼️ Keeping custom uploaded profile picture, ignoring provider image');
            }
          }
          
          transaction.update(userRef, updateData);
          return { userRef, isNew: false };
        } else {
          // Completely new user - create within transaction. Their key is
          // FavCircles' own id, never a sign-in provider's (Wes, 2026-10-09:
          // one plain key per person). Firebase Auth's uid already is ours;
          // Apple/Google ids live only in linkedProviders, which is how a
          // returning sign-in finds the account.
          const newUserId = provider === 'firebase' ? uid : db.collection(COLLECTIONS.USERS).doc().id;
          console.log(`🆕 Creating new user with ID: ${newUserId}, provider: ${provider}`);
          
          // Handle alternate emails for new users (especially Apple Sign In)
          // Only the provider-verified email: an address typed into the
          // request would let someone pre-claim another person's email and
          // inherit their later sign-in
          const alternateEmails = [];
          const primaryEmail = email;
          
          const userData = createUser({
            uid: newUserId,
            email: primaryEmail,
            alternateEmails,
            displayName: name,
            profilePicture: picture,
            linkedProviders: { [provider]: uid } // Store original complex UID in linkedProviders
          });
          
          userRef = db.collection(COLLECTIONS.USERS).doc(newUserId);
          transaction.set(userRef, userData);
          return { userRef, isNew: true, userData };
        }
      });
      
      // Fetch the user after transaction completes
      const finalUserDoc = await result.userRef.get();
      user = serializeDoc(finalUserDoc);
      
      if (result.isNew) {
        isNewSocialUser = true;
        simpleUid = result.userRef.id;
        console.log(`✅ New user created successfully with ID: ${simpleUid} (original: ${uid})`);

        // App Clip signups: stamp acquisition fields (analytics only — points
        // still flow through the authenticated /api/rewards/scan call). This
        // route has no validator chain, so validate the code shape inline.
        const isClipSignup = req.body.signupSource === 'app_clip'
          && /^[A-Za-z0-9]{6}$/.test(String(req.body.stickerCode || ''));
        if (isClipSignup) {
          await require('../services/rewardService')
            .attributeClipSignup(simpleUid, req.body.stickerCode);
        }

        // Complete onboarding for new user. Clip signups defer it (fire-and-
        // forget) so the in-store first impression isn't blocked on the
        // sample-place lookup; the clip renders nothing onboarding produces.
        try {
          console.log(`🎯 Starting onboarding for new user ${simpleUid}...`);
          // Social signups usually have no zipcode, but pass the city when we
          // have one so the sample place is local to the user
          const userCity = (user.location || '').split(',')[0].trim();
          if (isClipSignup) {
            OnboardingService.completeUserOnboarding(
              simpleUid,
              userCity ? { city: userCity } : null
            ).catch(err => console.error(`❌ Deferred clip onboarding failed for ${simpleUid}:`, err));
          } else {
            await OnboardingService.completeUserOnboarding(
              simpleUid,
              userCity ? { city: userCity } : null,
              { skipSamplePlace: OnboardingService.firstFavoriteReplacesSample(clientFromRequest(req)) }
            );
            console.log(`✅ Onboarding completed for user ${simpleUid}${userCity ? ` (city: ${userCity})` : ''}`);
          }

          // Bot-pattern watch (alerts the admin, never blocks)
          require('../services/signupMonitor').recordSignup({ ip: req.ip, email: user.email, provider, userId: simpleUid });
          // Welcome email (fire-and-forget; never blocks signup)
          if (user.email) {
            require('../services/storeWelcomeEmailService').sendGenericWelcome(simpleUid, user.email, user.displayName)
              .catch(err => console.error('Welcome email failed:', err.message));
          }
        } catch (error) {
          console.error(`❌ Onboarding failed for user ${simpleUid}:`, error);
          // Don't fail the registration if onboarding fails
        }
      } else {
        console.log(`✅ Existing user updated successfully`);
      }
    }

    // Update lastLogin timestamp
    const now = new Date().toISOString();
    await userRef.update({
      lastLogin: now,
      updatedAt: now
    });
    console.log(`📅 Updated lastLogin for user ${user.id}`);

    // Create JWT token for API access with normalized ID
    const normalizedId = normalizeUserId(user.id || user.uid);
    logNormalization('Firebase Auth Response', user.id || user.uid, normalizedId);
    
    console.log(`🆔 Creating JWT token with normalized UID: ${normalizedId}`);
    const token = jwt.sign(
      { 
        uid: normalizedId,
        email: user.email 
      },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRE }
    );

    // Check for potential duplicate accounts and suggest merge
    let duplicateSuggestion = null;
    try {
      duplicateSuggestion = await checkForDuplicateAccounts(user);
    } catch (error) {
      console.error('Error checking for duplicates:', error);
      // Continue with login even if duplicate check fails
    }

    // Always return normalized ID to iOS app
    const responseUserId = normalizedId;
    console.log(`📤 Returning normalized user ID: ${responseUserId}`)
    
    const response = {
      success: true,
      token,
      refreshToken: token, // For now, use same token as refresh token
      expiresIn: getTokenExpiresInSeconds(),
      user: {
        _id: responseUserId, // Always normalized ID
        email: user.email || '',
        displayName: user.displayName || name || 'Unknown User',
        firstName: user.firstName || null,
        lastName: user.lastName || null,
        phoneNumber: user.phoneNumber || null,
        profilePicture: user.profilePicture || picture || null,
        bio: user.bio || null,
        location: user.location || null,
        // The app's copy of you starts from this: without it a sign-in looked
        // like "no zipcode" and the phone's location replaced yours (2026-11-27)
        zipcode: user.zipcode || null,
        friends: user.friends || [],
        friendRequests: user.friendRequests || [],
        followersCount: user.followersCount || 0,
        followingCount: user.followingCount || 0,
        createdAt: user.createdAt || new Date().toISOString()
      },
      duplicateSuggestion: duplicateSuggestion, // Include duplicate suggestion if found
      // Social signups need this to run the same first-session onboarding
      // (welcome carousel → first-people sheet) that email signups get
      isNewUser: isNewSocialUser
    };

    console.log('📤 Sending auth response with normalized ID:', {
      originalUid: uid,
      normalizedId: responseUserId,
      tokenUid: normalizedId
    });

    res.status(200).json(response);
  } catch (error) {
    console.error('Firebase auth error:', error);
    next(error);
  }
};

// @desc    Register user with email and password
// @route   POST /api/auth/register
// @access  Public
exports.register = async (req, res, next) => {
  try {
    const { email, password, displayName, zipcode } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required'
      });
    }

    // Normalize email to lowercase to prevent duplicates
    const normalizedEmail = email.toLowerCase().trim();
    
    // Block private relay emails - users must use real email
    if (normalizedEmail.includes('@privaterelay.appleid.com')) {
      console.log(`❌ Blocking private relay email in registration: ${maskEmail(normalizedEmail)}`);
      return res.status(400).json({
        success: false,
        message: 'Private relay emails are not allowed. Please use your real email address.',
        code: 'PRIVATE_RELAY_NOT_ALLOWED'
      });
    }

    let result;
    try {
      // Use transaction to prevent race conditions
      result = await db.runTransaction(async (transaction) => {
      // Check if user already exists with this email
      const existingUsersQuery = await transaction.get(
        db.collection(COLLECTIONS.USERS)
          .where('email', '==', normalizedEmail)
          .limit(1)
      );
      
      if (!existingUsersQuery.empty) {
        // SECURITY: registering on an existing email must NEVER grant access
        // to that account. The old behavior here silently overwrote the
        // account's password and returned a session — anyone who knew an
        // email could take the account over (and real users who "signed up
        // again" hijacked themselves, losing their old password). The app
        // shows "Welcome back — sign in" on this code. Social-login users
        // who want a password set one in-app: Profile → Settings.
        const err = new Error('An account with this email already exists. Please sign in instead.');
        err.accountExists = true;
        throw err;
      } else {
        // No existing user - create new account
        let userRecord;
        try {
          userRecord = await auth.createUser({
            email: normalizedEmail,
            password,
            displayName: displayName || normalizedEmail.split('@')[0]
          });
        } catch (error) {
          if (error.code === 'auth/email-already-exists') {
            // Auth record exists without a Firestore doc (half-created
            // account). Adopting it here would grant a session without
            // proving ownership — same takeover class as above. Send them
            // to sign-in, which validates the password they actually set.
            const err = new Error('An account with this email already exists. Please sign in instead.');
            err.accountExists = true;
            throw err;
          } else {
            throw error;
          }
        }

        // Geocode zipcode if provided to get city/state
        let locationData = {};
        if (zipcode) {
          locationData = await geocodeZipcode(zipcode);
        }

        // Create user profile in Firestore within transaction
        const userData = createUser({
          uid: userRecord.uid,
          email: userRecord.email,
          displayName: displayName || userRecord.displayName || normalizedEmail.split('@')[0],
          profilePicture: null,
          linkedProviders: { manual: userRecord.uid },
          zipcode: zipcode || null,
          location: locationData.city && locationData.state ? `${locationData.city}, ${locationData.state}` : null,
          lastKnownLocation: locationData.coordinates || null
        });

        const userRef = db.collection(COLLECTIONS.USERS).doc(userRecord.uid);
        transaction.set(userRef, userData);
        return { userRef, isNew: true, userData: { id: userRecord.uid, ...userData } };
      }
    });
    } catch (transactionError) {
      console.error('Transaction error during registration:', transactionError);
      if (transactionError.accountExists) {
        // Distinct code so the app can offer "Welcome back — sign in"
        // with the email prefilled instead of a dead-end error
        return res.status(409).json({
          success: false,
          message: transactionError.message,
          code: 'ACCOUNT_EXISTS',
          email: normalizedEmail
        });
      }
      if (transactionError.message) {
        return res.status(400).json({
          success: false,
          message: transactionError.message
        });
      }
      throw transactionError;
    }
    
    // Fetch the user after transaction completes
    let user;
    if (result.isNew) {
      user = result.userData;

      // Clip attribution, onboarding, signup watch, welcome email
      const counts = await finishNewAccount(
        { ...user, id: normalizeUserId(user.id || user.uid) },
        { ip: req.ip, provider: 'password', signupSource: req.body.signupSource, stickerCode: req.body.stickerCode,
          client: clientFromRequest(req) }
      );
      user.circlesCount = counts.circlesCount;
      user.placesCount = counts.placesCount;
    } else {
      const userDoc = await result.userRef.get();
      user = serializeDoc(userDoc);
    }

    // Create JWT token with normalized ID
    const normalizedId = normalizeUserId(user.id || user.uid);
    logNormalization('Register Response', user.id || user.uid, normalizedId);
    
    const token = jwt.sign(
      { 
        uid: normalizedId,
        email: user.email 
      },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRE }
    );

    res.status(201).json({
      success: true,
      token,
      refreshToken: token,
      expiresIn: getTokenExpiresInSeconds(),
      user: {
        _id: normalizedId, // Always normalized ID
        email: user.email,
        displayName: user.displayName,
        firstName: user.firstName || null,
        lastName: user.lastName || null,
        phoneNumber: user.phoneNumber || null,
        profilePicture: user.profilePicture,
        bio: user.bio || null,
        location: user.location || null,
        // The app's copy of you starts from this: without it a sign-in looked
        // like "no zipcode" and the phone's location replaced yours (2026-11-27)
        zipcode: user.zipcode || null,
        friends: user.friends || [],
        friendRequests: user.friendRequests || [],
        followersCount: user.followersCount || 0,
        followingCount: user.followingCount || 0,
        circlesCount: user.circlesCount || 0,
        placesCount: user.placesCount || 0,
        createdAt: user.createdAt
      }
    });
  } catch (error) {
    console.error('Registration error:', error);
    next(error);
  }
};

// @desc    Login user with email and password
// @route   POST /api/auth/login
// @access  Public
exports.login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required'
      });
    }

    // Normalize email to lowercase to prevent duplicates
    const normalizedEmail = email.toLowerCase().trim();
    
    // Block private relay emails - users must use real email
    if (normalizedEmail.includes('@privaterelay.appleid.com')) {
      console.log(`❌ Blocking private relay email in login: ${maskEmail(normalizedEmail)}`);
      return res.status(400).json({
        success: false,
        message: 'Private relay emails are not allowed. Please use your real email address.',
        code: 'PRIVATE_RELAY_NOT_ALLOWED'
      });
    }

    // Wrong passwords for ONE email, from any address, on any server copy
    // (services/wrongTryLimit): after 10 in 15 minutes the email waits out
    // the window. The try is counted before Firebase is asked, so a burst of
    // parallel guesses meets the cap too; the right password clears it.
    // Before the account lookup, so an email with no account answers the same
    // way as one with (a lock must not tell a guesser which emails are ours).
    const wrongTries = require('../services/wrongTryLimit');
    // Two counts: this email from this visitor's address (10), and this
    // email from anywhere (40), so a stranger's ten guesses don't lock the
    // real person out but a spread-out attack is still stopped
    const tryKeys = [
      ['login-wrong', `${normalizedEmail}|${require('../middleware/trustedClientIp').clientIp(req) || ''}`],
      ['login-wrong-any', normalizedEmail]
    ];
    const tries = await Promise.all(tryKeys.map(([bucket, key]) => wrongTries.take(bucket, key)));
    const passwordTry = tries.find((t) => !t.allowed) || tries.find((t) => t.count >= t.max) || tries[0];
    const anyCounted = tries.some((t) => t.count > 0);
    const giveBackTries = () => Promise.all(tryKeys.map(([bucket, key], i) => (tries[i].count > 0 ? wrongTries.giveBack(bucket, key) : null)));
    const clearTries = () => Promise.all(tryKeys.map(([bucket, key], i) => (tries[i].count > 0 ? wrongTries.clear(bucket, key) : null)));
    if (!passwordTry.allowed) {
      console.log(`🔒 Too many wrong passwords for ${maskEmail(normalizedEmail)}: refused without checking`);
      return res.status(429).json({
        success: false,
        message: 'Too many wrong passwords. Try again in a few minutes, or reset your password.'
      });
    }

    // Get user by email from Firebase Auth
    let userRecord;
    try {
      console.log(`🔍 Looking up user in Firebase Auth with email: ${maskEmail(normalizedEmail)}`);
      userRecord = await auth.getUserByEmail(normalizedEmail);
      console.log(`✅ Found user in Firebase Auth: ${userRecord.uid}, email: ${maskEmail(userRecord.email)}`);
    } catch (error) {
      console.log(`❌ Firebase Auth lookup error:`, error.code, error.message);
      if (error.code === 'auth/user-not-found') {
        return res.status(401).json({
          success: false,
          message: 'Invalid credentials'
        });
      }
      throw error;
    }

    // Verify password using Firebase REST API
    if (!firebaseApiKey) {
      console.error('❌ FIREBASE_API_KEY not configured');
      console.error('❌ Environment variables check:');
      console.error('   - FIREBASE_API_KEY exists:', !!process.env.FIREBASE_API_KEY);
      console.error('   - firebaseApiKey from config:', !!firebaseApiKey);
      return res.status(500).json({
        success: false,
        message: 'Server configuration error'
      });
    }

    const firebaseAuthUrl = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${firebaseApiKey}`;
    
    console.log(`🔐 Attempting to verify password for email: ${maskEmail(normalizedEmail)}`);
    console.log(`🔗 Firebase Auth URL: ${firebaseAuthUrl.substring(0, 80)}...`);
    
    try {
      const authResponse = await fetch(firebaseAuthUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email: normalizedEmail,
          password: password,
          returnSecureToken: true
        })
      });

      const authData = await authResponse.json();
      console.log(`📤 Firebase Auth Response Status: ${authResponse.status}`);

      if (!authResponse.ok) {
        console.log('❌ Firebase authentication failed:', authData.error?.message || 'Unknown error');
        require('../services/securityWatch').note('login_failed', { req, email: normalizedEmail });
        if (authResponse.status === 429 || authResponse.status >= 500) {
          // Firebase itself is busy or down: that is not a wrong password
          if (anyCounted) await giveBackTries();
        } else if (passwordTry.count >= passwordTry.max) {
          require('../services/securityWatch').note('login_locked', { req, email: normalizedEmail, ip: require('../middleware/trustedClientIp').clientIp(req) || null, detail: { wrongPasswords: passwordTry.count, minutes: 15 } });
        }
        console.log('❌ Error details:', JSON.stringify(authData.error || {}));
        return res.status(401).json({
          success: false,
          message: 'Invalid credentials'
        });
      }

      console.log('✅ Password verified successfully via Firebase REST API');
      if (anyCounted) await clearTries();
    } catch (error) {
      // Firebase could not be asked: that is not a wrong password
      if (anyCounted) await giveBackTries();
      return sendServiceError(res, error, { log: '❌ Firebase REST API error', fallbackMessage: 'Authentication service error' });
    }

    // Get user profile from Firestore - check by email first for account merging
    let userDoc;
    let userRef;
    let user;
    
    // First, try to find user by email (for account merging)
    const usersWithEmail = await db.collection(COLLECTIONS.USERS)
      .where('email', '==', normalizedEmail)
      .limit(1)
      .get();
    
    if (!usersWithEmail.empty) {
      // Found user by email
      userDoc = usersWithEmail.docs[0];
      userRef = userDoc.ref;
      user = serializeDoc(userDoc);

      // The password must belong to THIS account. Anyone can create a
      // password record for an address through Firebase's public sign-up, and
      // an account that only ever used Apple, a passkey or an emailed code
      // has none of its own: matching by email alone signed that stranger in
      // as the account (security audit 2026-12-17). The record counts when
      // its id is one of the account's own keys (we made it: register,
      // Settings → set a password, an earlier sign-in) or its address was
      // verified (only the inbox's owner can do that).
      const passwordIsTheirs = userRecord.emailVerified === true
        || require('../services/sessionToken').tokenMatchesAccount(userRecord.uid, userDoc.id, userDoc.data())
        || await isMergedInto(userRecord.uid, userDoc.id);
      if (!passwordIsTheirs) {
        console.warn(`🚫 Password sign-in refused: Auth record ${userRecord.uid} is not linked to account ${userDoc.id}`);
        require('../services/securityWatch').note('unlinked_password_login', {
          req, uid: userDoc.id, email: normalizedEmail,
          detail: { passwordRecord: userRecord.uid, recordMade: userRecord.metadata && userRecord.metadata.creationTime, accountSignsInWith: Object.keys(user.linkedProviders || {}).join(', ') }
        });
        return res.status(401).json({ success: false, message: 'Invalid credentials' });
      }
      
      // Update linkedProviders to include manual login
      const linkedProviders = user.linkedProviders || {};
      linkedProviders.manual = userRecord.uid;
      
      const now = new Date().toISOString();
      await userRef.update({
        linkedProviders,
        lastLogin: now,
        updatedAt: now
      });
      
      // Re-fetch the updated user
      userDoc = await userRef.get();
      user = serializeDoc(userDoc);
    } else {
      // No user found by email, try by UID
      userRef = db.collection(COLLECTIONS.USERS).doc(userRecord.uid);
      userDoc = await userRef.get();
      
      if (!userDoc.exists) {
        // Create profile if it doesn't exist (shouldn't happen normally)
        const userData = createUser({
          uid: userRecord.uid,
          email: userRecord.email,
          displayName: userRecord.displayName || email.split('@')[0],
          profilePicture: null,
          linkedProviders: { manual: userRecord.uid }
        });
        await userRef.set(userData);
        user = { id: userRecord.uid, ...userData };
      } else {
        user = serializeDoc(userDoc);
        
        // Update lastLogin for existing user
        const now = new Date().toISOString();
        await userRef.update({
          lastLogin: now,
          updatedAt: now
        });
      }
    }
      
    // Create JWT token with normalized ID
    const normalizedId = normalizeUserId(user.id || user.uid);
    logNormalization('Login Response', user.id || user.uid, normalizedId);
    
    const token = jwt.sign(
      { 
        uid: normalizedId,
        email: user.email 
      },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRE }
    );

    res.status(200).json({
      success: true,
      token,
      refreshToken: token,
      expiresIn: getTokenExpiresInSeconds(),
      user: {
        _id: normalizedId, // Always normalized ID
        email: user.email,
        displayName: user.displayName,
        firstName: user.firstName || null,
        lastName: user.lastName || null,
        phoneNumber: user.phoneNumber || null,
        profilePicture: user.profilePicture,
        bio: user.bio || null,
        location: user.location || null,
        // The app's copy of you starts from this: without it a sign-in looked
        // like "no zipcode" and the phone's location replaced yours (2026-11-27)
        zipcode: user.zipcode || null,
        friends: user.friends || [],
        friendRequests: user.friendRequests || [],
        followersCount: user.followersCount || 0,
        followingCount: user.followingCount || 0,
        createdAt: user.createdAt
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    next(error);
  }
};

// @desc    Get current user profile
// @route   GET /api/auth/me
// @access  Private
exports.getMe = async (req, res, next) => {
  try {
    const userRef = db.collection(COLLECTIONS.USERS).doc(req.user.uid);
    const userDoc = await userRef.get();

    if (!userDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    const user = serializeDoc(userDoc);

    const normalizedId = normalizeUserId(user.id);
    
    res.status(200).json({
      success: true,
      user: {
        _id: normalizedId, // Always normalized ID
        email: user.email,
        displayName: user.displayName,
        firstName: user.firstName || null,
        lastName: user.lastName || null,
        phoneNumber: user.phoneNumber || null,
        profilePicture: user.profilePicture,
        bio: user.bio,
        location: user.location,
        // The app's copy of you starts from this: without it a sign-in looked
        // like "no zipcode" and the phone's location replaced yours (2026-11-27)
        zipcode: user.zipcode || null,
        friends: user.friends,
        followersCount: user.followersCount || 0,
        followingCount: user.followingCount || 0,
        createdAt: user.createdAt,
        activityPrivacy: require('../services/activityPrivacy').normalizeActivityPrivacy(user.activityPrivacy),
        // Instant App Clip account, email not confirmed yet: the app asks for the code
        emailUnverified: user.emailUnverified === true
      }
    });
  } catch (error) {
    console.error('Get user profile error:', error);
    next(error);
  }
};

// @desc    Update user profile
// @route   PUT /api/auth/me
// @access  Private
exports.updateProfile = async (req, res, next) => {
  try {
    const { displayName, firstName, lastName, phoneNumber, bio, location, zipcode, profilePicture } = req.body;
    
    // Debug logging
    console.log('🔍 updateProfile - Received data:');
    console.log('   - displayName:', displayName);
    console.log('   - firstName:', firstName);
    console.log('   - lastName:', lastName);
    console.log('   - bio:', bio);
    console.log('   - location:', location);
    console.log('   - zipcode:', zipcode);
    console.log('   - profilePicture:', profilePicture ? 'provided' : 'not provided');
    
    const updateData = {
      updatedAt: new Date().toISOString()
    };

    if (displayName !== undefined) updateData.displayName = displayName;
    if (firstName !== undefined) updateData.firstName = firstName;
    if (lastName !== undefined) updateData.lastName = lastName;
    if (displayName !== undefined || firstName !== undefined || lastName !== undefined) {
      // A rename here must be findable by name search too, exactly as
      // PUT /users/me does: searchTokens/searchName/displayNameLowercase come
      // from the one tokenizer (services/userSearchService), built from all
      // three name fields. This legacy path used to leave the old name in search.
      const current = (await db.collection(COLLECTIONS.USERS).doc(req.user.uid).get()).data() || {};
      Object.assign(updateData, require('../services/userSearchService').userSearchFields({
        displayName: displayName !== undefined ? displayName : current.displayName,
        firstName: firstName !== undefined ? firstName : current.firstName,
        lastName: lastName !== undefined ? lastName : current.lastName
      }));
    }
    if (phoneNumber !== undefined) updateData.phoneNumber = phoneNumber;
    if (bio !== undefined) updateData.bio = bio;
    if (location !== undefined) updateData.location = location;
    
    // Handle zipcode update and geocode it
    if (zipcode !== undefined) {
      updateData.zipcode = zipcode;
      
      // If zipcode is provided and valid, geocode it to get city/state
      if (zipcode && /^\d{5}$/.test(zipcode)) {
        const locationData = await geocodeZipcode(zipcode);
        if (locationData.city && locationData.state) {
          updateData.location = `${locationData.city}, ${locationData.state}`;
          console.log(`📍 Geocoded zipcode ${zipcode} to ${updateData.location}`);
        }
      }
    }
    if (profilePicture !== undefined) {
      updateData.profilePicture = profilePicture;
      // Mark that user has uploaded a custom profile picture
      if (profilePicture && profilePicture.includes('firebasestorage.googleapis.com')) {
        updateData.hasCustomProfilePicture = true;
        console.log('🖼️ Setting hasCustomProfilePicture flag to true');
      }
    }
    
    // Debug logging of update data

    const userRef = db.collection(COLLECTIONS.USERS).doc(req.user.uid);
    await userRef.update(updateData);

    // Get updated user
    const updatedUserDoc = await userRef.get();
    const user = serializeDoc(updatedUserDoc);

    // Piggy bank: 5 FavCoins the first time the profile is complete (photo +
    // bio). One-time dedup key — later edits just come back duplicate.
    if (user.profilePicture && user.bio) {
      require('../services/piggyBankService').credit({
        userId: req.user.uid,
        eventType: 'profile_completed',
        sourceRef: {}
      }).catch(() => {});
    }

    const normalizedId = normalizeUserId(user.id);
    
    // Debug logging of retrieved user
    console.log('✅ updateProfile - Retrieved user after update:');
    console.log('   - firstName:', user.firstName);
    console.log('   - lastName:', user.lastName);
    
    res.status(200).json({
      success: true,
      user: {
        _id: normalizedId, // Always normalized ID
        email: user.email,
        displayName: user.displayName,
        firstName: user.firstName || null,
        lastName: user.lastName || null,
        phoneNumber: user.phoneNumber || null,
        profilePicture: user.profilePicture,
        bio: user.bio,
        location: user.location,
        zipcode: user.zipcode || null,
        followersCount: user.followersCount || 0,
        followingCount: user.followingCount || 0,
        createdAt: user.createdAt
      }
    });
  } catch (error) {
    console.error('Update profile error:', error);
    next(error);
  }
};

// @desc    Send a branded password reset email (works for social-login accounts
//          too — completing the reset adds email/password sign-in to the same
//          account). Sent via our own SMTP for deliverability instead of
//          Firebase's default noreply@<project>.firebaseapp.com sender.
// @route   POST /api/auth/forgot-password
// @access  Public
exports.forgotPassword = async (req, res) => {
  // Always respond success so the endpoint can't be used to probe which
  // emails have accounts
  const genericResponse = {
    success: true,
    message: 'If an account exists for that email, a reset link has been sent.'
  };

  try {
    const { email } = req.body;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, message: 'A valid email is required' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();

    // Check existence explicitly: generatePasswordResetLink throws an opaque
    // "INTERNAL ASSERT FAILED" (not auth/user-not-found) for unknown emails,
    // and a different status code would leak which emails have accounts
    try {
      await auth.getUserByEmail(normalizedEmail);
    } catch (error) {
      if (error.code === 'auth/user-not-found') {
        console.log(`🔑 Password reset requested for unknown email: ${maskEmail(normalizedEmail)}`);
        return res.json(genericResponse);
      }
      throw error;
    }

    const resetLink = await auth.generatePasswordResetLink(normalizedEmail);

    // Personalize with the display name when we have one
    let displayName = null;
    try {
      const db = getFirestore();
      const snapshot = await db.collection(COLLECTIONS.USERS)
        .where('email', '==', normalizedEmail)
        .limit(1)
        .get();
      if (!snapshot.empty) {
        displayName = snapshot.docs[0].data().displayName || null;
      }
    } catch (lookupError) {
      console.warn('Password reset: name lookup failed:', lookupError.message);
    }

    const emailService = require('../services/emailService');
    await emailService.sendPasswordResetEmail(normalizedEmail, resetLink, displayName);
    console.log(`🔑 Branded password reset email sent to ${maskEmail(normalizedEmail)}`);

    res.json(genericResponse);
  } catch (error) {
    console.error('❌ Forgot password error:', error);
    // Still generic — don't leak whether the account exists or why it failed
    res.status(500).json({ success: false, message: 'Failed to send reset email. Please try again.' });
  }
};

// Whether the account `fromId` was folded into `intoId` (services/accountMergeService)
const isMergedInto = async (fromId, intoId) => {
  const doc = await db.collection(COLLECTIONS.USERS).doc(String(fromId)).get();
  return doc.exists && doc.data().mergedInto === intoId;
};

// @desc    Refresh JWT token
// @route   POST /api/auth/refresh-token
// @access  Public
exports.refreshToken = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json({
        success: false,
        message: 'Refresh token is required'
      });
    }

    // Verify the refresh token
    let decoded;
    try {
      decoded = jwt.verify(refreshToken, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch (error) {
      return res.status(401).json({
        success: false,
        message: 'Invalid refresh token'
      });
    }
    // Only a session renews. A purpose-scoped token (the Swarm import state
    // travels in a URL) or an AI-connector token is not one; this endpoint
    // used to trade either for a full session (security audit 2026-12-17)
    if (decoded.purpose || decoded.src || decoded.aud || !decoded.uid || typeof decoded.uid !== 'string') {
      require('../services/securityWatch').note('refresh_not_session', {
        req, uid: typeof decoded.uid === 'string' ? decoded.uid : null, detail: { purpose: decoded.purpose, src: decoded.src, aud: decoded.aud }
      });
      return res.status(401).json({ success: false, message: 'Invalid refresh token' });
    }

    // The same account lookup as middleware/firebaseAuth: the id as sent,
    // its normalized spelling, then the email's account only when the
    // token's uid is one of that account's own keys
    const { tokenMatchesAccount, sessionRevoked } = require('../services/sessionToken');
    let userDoc = null;
    let actualUserId = null;
    const candidates = [...new Set([decoded.uid, normalizeUserId(decoded.uid)].filter(Boolean))];
    for (const id of candidates) {
      const doc = await db.collection(COLLECTIONS.USERS).doc(id).get();
      if (doc.exists) { userDoc = doc; actualUserId = id; break; }
    }
    if (!userDoc && decoded.email) {
      const usersWithEmail = await db.collection(COLLECTIONS.USERS)
        .where('email', '==', String(decoded.email).toLowerCase().trim())
        .limit(1)
        .get();
      if (!usersWithEmail.empty && tokenMatchesAccount(decoded.uid, usersWithEmail.docs[0].id, usersWithEmail.docs[0].data())) {
        userDoc = usersWithEmail.docs[0];
        actualUserId = userDoc.id;
      } else if (!usersWithEmail.empty) {
        require('../services/securityWatch').note('stale_token_email', {
          req, email: decoded.email, detail: { tokenUid: decoded.uid, accountNow: usersWithEmail.docs[0].id, via: 'refresh' }
        });
      }
    }

    if (!userDoc || !userDoc.exists) {
      console.error(`❌ User not found for refresh token. Tried: ${candidates.join(', ')}, email: ${maskEmail(decoded.email)}`);
      return res.status(401).json({
        success: false,
        message: 'User no longer exists'
      });
    }

    // A merged-away account refreshes as the person it now is
    if (userDoc.data().mergedInto) {
      const survivor = await db.collection(COLLECTIONS.USERS).doc(userDoc.data().mergedInto).get();
      if (survivor.exists) {
        userDoc = survivor;
        actualUserId = survivor.id;
      }
    }

    // A suspended account or a session that was voided doesn't renew: the
    // new token's fresh date would otherwise slip past the cut-off
    const account = userDoc.data();
    if (account.banned === true) {
      return res.status(403).json({ success: false, code: 'account_banned', message: 'This account has been suspended.' });
    }
    if (sessionRevoked(decoded, account)) {
      return res.status(401).json({ success: false, code: 'session_revoked', message: 'Please sign in again.' });
    }

    // New token carrying the account's own key and its own stored email
    const token = jwt.sign(
      { 
        uid: actualUserId, // the account's own key, so an old spelling heals on refresh
        email: account.email || undefined
      },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRE }
    );

    res.status(200).json({
      success: true,
      token,
      expiresIn: getTokenExpiresInSeconds()
    });
  } catch (error) {
    console.error('Refresh token error:', error);
    next(error);
  }
};

// Helper function to check for potential duplicate accounts
async function checkForDuplicateAccounts(user) {
  try {
    const duplicateAccounts = [];
    
    // Skip duplicate check for private relay emails (they're blocked anyway)
    if (!user.email || user.email.includes('@privaterelay.appleid.com')) {
      return null;
    }
    
    // Find accounts with same display name but different email (potential Apple Sign In duplicates)
    if (user.displayName) {
      const nameQuery = await db.collection(COLLECTIONS.USERS)
        .where('displayName', '==', user.displayName)
        .get();
      
      nameQuery.docs.forEach(doc => {
        const otherUser = serializeDoc(doc);
        if (otherUser.id !== user.id &&
            otherUser.email &&
            otherUser.email !== user.email) {
          // Same name + different email is the only detectable signal for the
          // Apple-vs-Google different-address case — surfaced as a suggestion
          // only, the user decides whether it's really them
          const isRelay = otherUser.email.includes('@privaterelay.appleid.com');
          duplicateAccounts.push({
            id: otherUser.id,
            // Someone else's account as far as we know: enough of the address
            // to recognise your own, never the whole of it
            email: maskEmail(otherUser.email),
            displayName: otherUser.displayName,
            matchType: isRelay ? 'privateRelay' : 'sameName',
            reason: isRelay
              ? 'Private relay account with same display name'
              : 'Another account with the same name'
          });
        }
      });
    }
    
    // Find accounts where current user's email is in alternateEmails
    const alternateEmailQuery = await db.collection(COLLECTIONS.USERS)
      .where('alternateEmails', 'array-contains', user.email)
      .get();
    
    alternateEmailQuery.docs.forEach(doc => {
      const otherUser = serializeDoc(doc);
      if (otherUser.id !== user.id && !duplicateAccounts.find(acc => acc.id === otherUser.id)) {
        duplicateAccounts.push({
          id: otherUser.id,
          email: otherUser.email ? maskEmail(otherUser.email) : null,
          displayName: otherUser.displayName,
          matchType: 'alternateEmail',
          reason: 'Your email found in alternate emails'
        });
      }
    });
    
    if (duplicateAccounts.length > 0) {
      console.log(`🔍 Found ${duplicateAccounts.length} potential duplicate accounts for ${maskEmail(user.email)}`);
      return {
        message: 'We found potential duplicate accounts that can be merged.',
        duplicateAccounts: duplicateAccounts,
        suggestedAction: 'merge_accounts'
      };
    }
    
    return null;
  } catch (error) {
    console.error('Error checking for duplicate accounts:', error);
    return null;
  }
}

// @desc    Change user password
// @route   POST /api/users/change-password
// @access  Private
exports.changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const userId = req.user.uid;

    // Validate input (currentPassword is checked below — passkey/social
    // accounts have no password yet, so it can't be required unconditionally)
    if (!newPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password is required'
      });
    }

    // Validate new password strength
    if (newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 6 characters long'
      });
    }

    // Get user email from Firestore
    const userDoc = await db.collection(COLLECTIONS.USERS).doc(userId).get();
    if (!userDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    const userData = userDoc.data();
    const userEmail = userData.email;

    if (!userEmail) {
      return res.status(400).json({
        success: false,
        message: 'User email not found'
      });
    }

    // Passkey and social accounts are Firestore-only — no Firebase Auth
    // record, therefore no password to verify. For them this endpoint SETS
    // the first password, creating the Auth record on demand so email+password
    // login starts working. The caller is already authenticated as this uid,
    // which is a stronger proof of ownership than a current password.
    let authUser = null;
    try {
      authUser = await auth.getUser(userId);
    } catch (e) {
      if (e.code !== 'auth/user-not-found') throw e;
    }
    const hasPassword = !!authUser &&
      (authUser.providerData || []).some(p => p.providerId === 'password');

    if (!hasPassword) {
      try {
        if (!authUser) {
          await auth.createUser({
            uid: userId,
            email: userEmail,
            password: newPassword,
            emailVerified: false,
            displayName: userData.displayName || undefined
          });
          console.log(`🔑 Created Firebase Auth record on demand for ${userId} (set-password)`);
        } else {
          await auth.updateUser(userId, { password: newPassword });
          console.log(`🔑 Added password to existing Auth record for ${userId}`);
        }
      } catch (e) {
        if (e.code === 'auth/email-already-exists' && require('../services/emailProof').isEmailProven(userData)) {
          // A record someone made for this address through Firebase's public
          // sign-up, never verified and not this account's: it can't sign in
          // here (login refuses an unlinked record), and it must not stop
          // the proven owner from setting their own password. Replace it.
          const squatter = await auth.getUserByEmail(userEmail).catch(() => null);
          const theirs = squatter && (await db.collection(COLLECTIONS.USERS).doc(squatter.uid).get()).exists;
          const ownRecord = squatter && require('../services/sessionToken').tokenMatchesAccount(squatter.uid, userId, userData);
          if (squatter && !squatter.emailVerified && !theirs && !ownRecord) {
            await auth.deleteUser(squatter.uid);
            await auth.createUser({ uid: userId, email: userEmail, password: newPassword, emailVerified: false, displayName: userData.displayName || undefined });
            await userDoc.ref.update({ updatedAt: new Date().toISOString(), connectorsValidAfter: Date.now() });
            return res.status(200).json({ success: true, message: 'Password set successfully' });
          }
        }
        if (e.code === 'auth/email-already-exists') {
          // An ORPHANED auth record holds this email under a different uid —
          // the account-fragmentation vector. Don't touch it silently.
          console.error(`⚠️ set-password blocked: orphaned Auth record holds ${userEmail} (firestore uid ${userId})`);
          return res.status(409).json({
            success: false,
            message: 'This email is attached to an older sign-in record. Please contact support to finish setting a password.'
          });
        }
        throw e;
      }

      // A password change ends AI-assistant connections (services/sessionToken)
      await userDoc.ref.update({ updatedAt: new Date().toISOString(), connectorsValidAfter: Date.now() });
      return res.status(200).json({
        success: true,
        message: 'Password set successfully'
      });
    }

    // Password accounts: current password is required and verified
    if (!currentPassword) {
      return res.status(400).json({
        success: false,
        message: 'Current password and new password are required'
      });
    }

    // Verify current password using Firebase REST API
    if (!firebaseApiKey) {
      console.error('❌ FIREBASE_API_KEY not configured');
      return res.status(500).json({
        success: false,
        message: 'Server configuration error'
      });
    }

    const firebaseAuthUrl = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${firebaseApiKey}`;
    
    try {
      // First verify the current password
      const authResponse = await fetch(firebaseAuthUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email: userEmail,
          password: currentPassword,
          returnSecureToken: true
        })
      });

      const authData = await authResponse.json();

      if (!authResponse.ok) {
        console.log('❌ Current password verification failed:', authData.error?.message);
        return res.status(401).json({
          success: false,
          message: 'Current password is incorrect'
        });
      }

      console.log('✅ Current password verified successfully');
      
      // Update password using Firebase Admin SDK
      await auth.updateUser(userId, {
        password: newPassword
      });

      console.log('✅ Password updated successfully for user:', userId);

      // Update the user's updatedAt timestamp; a password change also ends
      // AI-assistant connections (services/sessionToken.sessionRevoked)
      await userDoc.ref.update({
        updatedAt: new Date().toISOString(),
        connectorsValidAfter: Date.now()
      });

      res.status(200).json({
        success: true,
        message: 'Password changed successfully'
      });

    } catch (error) {
      console.error('❌ Error during password change:', error);
      
      // Check for specific Firebase errors
      if (error.code === 'auth/weak-password') {
        return res.status(400).json({
          success: false,
          message: 'Password is too weak. Please use a stronger password.'
        });
      }
      
      return res.status(500).json({
        success: false,
        message: 'Failed to change password. Please try again.'
      });
    }

  } catch (error) {
    console.error('Change password error:', error);
    next(error);
  }
};