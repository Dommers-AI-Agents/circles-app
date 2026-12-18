#!/usr/bin/env node
// Favvy, FavCircles' own account (Wes, 2026-12-18; services/houseAccount.js).
// Creates the account, then copies the venues of Wes's public Charlotte
// circles into circles of hers with the same names. Quiet: no activity rows,
// no pushes, no FavCoins. Only what is already public is copied, and only the
// venue: never his notes, ratings, tags, photos or circle covers.
//
// Idempotent: run it again and it adds only what is missing.
//   DRY_RUN=true node scripts/favvy-setup.js     report, write nothing
//   node scripts/favvy-setup.js                  do it
const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { initializeFirebase, getFirestore, getAuth, getStorage } = require('../config/firebase');
initializeFirebase();
const db = getFirestore();
const { COLLECTIONS, createUser, createCircle } = require('../models/FirestoreModels');
const { HOUSE_ACCOUNT_EMAIL } = require('../services/houseAccount');
const plan = require('../services/favvy/plan');

const DRY = process.env.DRY_RUN === 'true';
const SOURCE_EMAIL = 'sgroiwes@gmail.com';
const SOURCE_CIRCLES = ['Charlotte NC', 'Belmont'];
const AVATAR = path.join(__dirname, '..', '..', 'Marketing', 'mascot', 'favvy-account', 'favvy-avatar.png');
const PROFILE = {
  displayName: 'Favvy · FavCircles',
  firstName: 'Favvy',
  lastName: '',
  bio: 'The official FavCircles account. Our team\'s guide to Charlotte: places people here already love, one new one a day.',
  location: 'Charlotte, NC',
  zipcode: '28202'
};

async function uploadAvatar(uid) {
  const bucket = getStorage().bucket();
  const file = `profile-images/${uid}/favvy-avatar.png`;
  const token = crypto.randomUUID();
  await bucket.upload(AVATAR, { destination: file, metadata: { contentType: 'image/png', cacheControl: 'public, max-age=31536000', metadata: { firebaseStorageDownloadTokens: token } } });
  return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(file)}?alt=media&token=${token}`;
}

async function ensureAccount() {
  const found = await db.collection(COLLECTIONS.USERS).where('email', '==', HOUSE_ACCOUNT_EMAIL).limit(1).get();
  if (!found.empty) return { uid: found.docs[0].id, created: false };
  if (DRY) return { uid: null, created: true };
  const auth = getAuth();
  let record;
  try { record = await auth.getUserByEmail(HOUSE_ACCOUNT_EMAIL); } catch (e) {
    // Nobody signs in as her: a long random password, kept nowhere
    record = await auth.createUser({ email: HOUSE_ACCOUNT_EMAIL, password: crypto.randomBytes(36).toString('base64url'), displayName: PROFILE.displayName });
  }
  const profilePicture = await uploadAvatar(record.uid);
  await db.collection(COLLECTIONS.USERS).doc(record.uid).set({
    ...createUser({ uid: record.uid, email: HOUSE_ACCOUNT_EMAIL, ...PROFILE, profilePicture, linkedProviders: { manual: record.uid }, lastKnownLocation: null }),
    isHouseAccount: true,
    isVerified: true,
    // No plan limits on our own account
    isPremium: true,
    manuallyVerified: true,
    onboardingCompleted: true,
    hasCompletedTutorial: true,
    createdBy: 'favvy-setup.js'
  });
  // Mail to her address goes nowhere: never send any
  await require('../services/emailSuppression').suppress(HOUSE_ACCOUNT_EMAIL, 'house account', 'favvy-setup.js');
  return { uid: record.uid, created: true };
}

(async () => {
  const account = await ensureAccount();
  console.log(`${DRY ? '[dry run] ' : ''}Favvy: ${account.created ? 'created' : 'already there'} ${account.uid || ''}`);

  const source = await db.collection(COLLECTIONS.USERS).where('email', '==', SOURCE_EMAIL).limit(1).get();
  const sourceId = source.docs[0].id;
  const circles = (await db.collection(COLLECTIONS.CIRCLES).where('owner', '==', sourceId).get()).docs
    .filter((d) => !d.data().deletedAt && SOURCE_CIRCLES.includes(String(d.data().name || '').trim()));

  const mine = account.uid
    ? (await db.collection(COLLECTIONS.PLACES).where('addedBy', '==', account.uid).select('globalPlaceId', 'deletedAt').get()).docs
      .map((d) => d.data()).filter((p) => !p.deletedAt).map((p) => p.globalPlaceId)
    : [];
  const have = new Set(mine);
  const { savePlace } = require('../services/placeSaveService');
  const { ensureCircle } = require('../services/favvy/dailyAction');
  const totals = { copied: 0, had: 0, skipped: 0, failed: 0 };

  for (const circleDoc of circles) {
    const circle = circleDoc.data();
    const name = String(circle.name).trim();
    const places = (await db.collection(COLLECTIONS.PLACES).where('circleId', '==', circleDoc.id).get()).docs
      .map((d) => d.data()).filter((p) => !p.deletedAt)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    const skipped = places.filter((p) => !plan.isCopyable(p, circle));
    const todo = places.filter((p) => plan.isCopyable(p, circle));
    console.log(`\n${name} (${circle.privacy}): ${places.length} places, ${todo.length} to copy, ${skipped.length} left out`);
    skipped.forEach((p) => console.log(`  left out: ${p.name}  [${p.privacy !== 'followCircle' && p.privacy ? `his privacy: ${p.privacy}` : !p.googlePlaceId ? 'not a Google-listed business' : `category: ${p.category}`}]`));
    totals.skipped += skipped.length;
    let circleId = null;
    if (!DRY) {
      circleId = await ensureCircle(account.uid, name);
      await db.collection(COLLECTIONS.CIRCLES).doc(circleId).update({ category: circle.category || 'other' }).catch(() => {});
    }
    for (const p of todo) {
      if (have.has(p.globalPlaceId)) { totals.had += 1; continue; }
      if (DRY) { totals.copied += 1; continue; }
      try {
        const result = await savePlace({ uid: account.uid }, plan.saveBodyFor(p, circleId), { house: true, silent: true });
        if (result.status === 201) { totals.copied += 1; have.add(p.globalPlaceId); } else if ((result.payload || {}).code === 'DUPLICATE_PLACE') { totals.had += 1; } else {
          totals.failed += 1;
          console.log(`  could not save ${p.name}: ${result.status} ${(result.payload || {}).message || ''}`);
        }
        if (result.afterResponse) await result.afterResponse();
      } catch (error) {
        totals.failed += 1;
        console.log(`  could not save ${p.name}: ${error.message}`);
      }
    }
  }
  // Anything of hers the rule no longer allows (a place named by its street address) comes back off
  if (account.uid) {
    const { unsave } = require('../services/favvy/dailyAction');
    const hers = (await db.collection(COLLECTIONS.PLACES).where('addedBy', '==', account.uid).get()).docs.filter((d) => !d.data().deletedAt);
    for (const doc of hers.filter((d) => plan.isAddressName(d.data()))) {
      console.log(`  ${DRY ? 'would take back' : 'taking back'}: ${doc.data().name}`);
      if (!DRY) await unsave(doc.id);
    }
  }
  console.log(`\n${DRY ? '[dry run] would copy' : 'copied'} ${totals.copied}, already had ${totals.had}, left out ${totals.skipped}, failed ${totals.failed}`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
