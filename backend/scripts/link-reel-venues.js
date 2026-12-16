// One-time pass (and re-runnable): give Reels for You clips that name a place
// their FavCircles venue (services/reels/reelVenueLinker). Idempotent: a clip
// is tried at most once every 30 days. DRY_RUN=true reports matches with our
// existing venues only and writes nothing. LIMIT=N caps the clips (default 300).
// RETRY_ALL=true also retries clips tried in the last 30 days.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
require('../config/firebase').initializeFirebase();
const { linkUnlinkedClips } = require('../services/reels/reelVenueLinker');

(async () => {
  const report = await linkUnlinkedClips({ dryRun: process.env.DRY_RUN === 'true', limit: Number(process.env.LIMIT) || 300, retryAll: process.env.RETRY_ALL === 'true' });
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
})().catch((error) => { console.error(error); process.exit(1); });
