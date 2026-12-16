#!/usr/bin/env node
// Gives every store setup code still waiting for its owner its own App Clip
// card ("<First>, your store is here"), and retires the cards of codes that
// were used or expired (services/storeSetupClipCard). Idempotent.
//   DRY_RUN=true node scripts/publish-store-setup-clip-cards.js
require('dotenv').config();
require('../config/firebase').initializeFirebase();
const { getFirestore } = require('../config/firebase');
const { syncStoreSetupCard } = require('../services/storeSetupClipCard');

(async () => {
  const snap = await getFirestore().collection('scanActions').where('kind', '==', 'storeSetup').get();
  for (const doc of snap.docs) {
    try {
      const result = await syncStoreSetupCard(doc.id, { dryRun: process.env.DRY_RUN === 'true' });
      console.log(doc.id, JSON.stringify(result));
    } catch (error) {
      console.error(doc.id, '❌', error.message);
    }
  }
  process.exit(0);
})();
