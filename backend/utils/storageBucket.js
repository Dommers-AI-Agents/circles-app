// backend/utils/storageBucket.js
//
// The name of this server's storage bucket, from configuration. Three files
// used to end with the production bucket's name written in as the last
// resort, so a copy of the server on another project (staging) could build
// links into, or delete from, production's bucket.
//
// Order: FIREBASE_STORAGE_BUCKET, then the default bucket of
// FIREBASE_PROJECT_ID, then the production name (only when neither is set:
// a local run with no configuration, as before).
const PRODUCTION_BUCKET = 'circles-app-83b67.firebasestorage.app';

function storageBucketName(env = process.env) {
  if (env.FIREBASE_STORAGE_BUCKET) return env.FIREBASE_STORAGE_BUCKET;
  if (env.FIREBASE_PROJECT_ID) return `${env.FIREBASE_PROJECT_ID}.firebasestorage.app`;
  return PRODUCTION_BUCKET;
}

module.exports = { storageBucketName, PRODUCTION_BUCKET };
