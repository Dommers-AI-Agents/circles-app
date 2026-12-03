#!/usr/bin/env node
// Publishes the App Clip card for friends' cards and profile QRs (https://api.favcircles.com/connect,
// which Apple matches for every /connect/<userId>). Run AFTER the App Clip build that
// opens /connect links is live on the App Store, together with CLIP_FRIEND_INVITE=1
// on the backend (the /connect page advertises the clip). Idempotent; DRY_RUN=true shows the
// words and whether the card exists without touching App Store Connect.
//
//   DRY_RUN=true node scripts/publish-friend-invite-clip-card.js
//   node scripts/publish-friend-invite-clip-card.js
require('dotenv').config();
// The service pulls in modules that open Firestore when they load
require('../config/firebase').initializeFirebase();
const { publishFriendInviteExperience } = require('../services/appClipExperienceService');

publishFriendInviteExperience({ dryRun: process.env.DRY_RUN === 'true' })
  .then((result) => { console.log(JSON.stringify(result, null, 2)); process.exit(0); })
  .catch((error) => { console.error('❌', error.message); process.exit(1); });
