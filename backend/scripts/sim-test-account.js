#!/usr/bin/env node
// backend/scripts/sim-test-account.js — throwaway accounts for driving the
// app on the simulator (Wes, 2026-12-16: "I want you to be able to do that").
//
//   node scripts/sim-test-account.js create            → prints {uid, email, password}
//   node scripts/sim-test-account.js delete <uid>      → removes it (and only it)
//   node scripts/sim-test-account.js list              → the ones still around
//
// The one narrow door a permission rule can allow, instead of raw requests to
// the live sign-up endpoint:
//  - every account is tour-sim-<time>@favcircles.com, flagged isTestAccount
//    (hidden from every people surface, services/hiddenAccounts.js)
//  - no welcome email (sendWelcome: false); the account is otherwise made
//    like a password sign-up (same user doc, default circles)
//  - delete refuses anything that isn't one of these: flagged, with that
//    email pattern, made by this script
require('dotenv').config();
const crypto = require('crypto');
const { initializeFirebase, getFirestore, getAuth } = require('../config/firebase');
const { COLLECTIONS, createUser } = require('../models/FirestoreModels');

const PATTERN = /^tour-sim-\d+@favcircles\.com$/;
const MARK = 'sim-test-account.js';

async function create() {
  const db = getFirestore();
  const auth = getAuth();
  const email = `tour-sim-${Date.now()}@favcircles.com`;
  const password = `Sim-${crypto.randomBytes(9).toString('base64url')}`;
  const record = await auth.createUser({ email, password, displayName: 'Tour Sim' });
  const userData = {
    ...createUser({
      uid: record.uid, email, displayName: 'Tour Sim', profilePicture: null,
      linkedProviders: { manual: record.uid }, zipcode: '28202', location: 'Charlotte, NC', lastKnownLocation: null
    }),
    isTestAccount: true,
    createdBy: MARK
  };
  await db.collection(COLLECTIONS.USERS).doc(record.uid).set(userData);
  const { finishNewAccount } = require('../services/newAccountService');
  await finishNewAccount({ ...userData, id: record.uid }, { provider: 'password', sendWelcome: false });
  return { uid: record.uid, email, password };
}

async function remove(uid) {
  if (!uid) throw new Error('usage: delete <uid>');
  const doc = await getFirestore().collection(COLLECTIONS.USERS).doc(uid).get();
  if (!doc.exists) throw new Error(`no user ${uid}`);
  const u = doc.data();
  if (!(u.isTestAccount === true && u.createdBy === MARK && PATTERN.test(String(u.email || '')))) {
    throw new Error(`refusing: ${uid} is not a simulator test account made by this script`);
  }
  await require('../services/accountDeletionService').deleteAccount(uid);
  return { deleted: uid, email: u.email };
}

async function list() {
  const snap = await getFirestore().collection(COLLECTIONS.USERS).where('createdBy', '==', MARK).get();
  return snap.docs.map((d) => ({ uid: d.id, email: d.data().email, createdAt: d.data().createdAt }));
}

(async () => {
  try { initializeFirebase && initializeFirebase(); } catch (e) { /* already */ }
  const [cmd, arg] = process.argv.slice(2);
  const run = { create, delete: () => remove(arg), list }[cmd];
  if (!run) { console.error('usage: sim-test-account.js create | delete <uid> | list'); process.exit(2); }
  const out = await run();
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
