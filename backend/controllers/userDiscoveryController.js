// backend/controllers/userDiscoveryController.js
const { getFirestore } = require('../config/firebase');
const { sendServiceError } = require('../utils/serviceError');
const { projectPublicUser } = require('../services/publicUserProjection');
const { FieldValue } = require('firebase-admin/firestore');
const { COLLECTIONS } = require('../models/FirestoreModels');
const geofire = require('geofire-common');
const { getPlaceCountMap } = require('../services/userStatsCache');
const { isHiddenAccount, HIDDEN_ACCOUNT_FIELDS } = require('../services/hiddenAccounts');
const { isHouseAccount } = require('../services/houseAccount');
const { nameOf, photoOf } = require('../services/userLookup');
const { getSuggestionsFor } = require('../services/suggestionEngine');
const { coarseDistanceKm } = require('../services/publicProjection');
const { clampPagination } = require('../utils/pagination');
const {
  getAssumedLocation,
  effectiveCoords,
  decorateUserCards,
  isFreshAssumedLocation
} = require('../services/userCardEnrichment');
const { decorateKnownBy } = require('../services/knownByService');

const db = getFirestore();

// Get user discovery suggestions for the network tabs:
//   popular          - scorecard of ALL users, ranked by places (connections/follows included)
//   discover / all   - only people you are NOT connected to and do NOT follow, ranked by places
//   nearby           - users closest by zipcode
//   friendsOfFriends - mutual connections (people your connections know)
//   following        - people you follow but aren't connected with yet (Connect offered)
const getDiscoverUsers = async (req, res) => {
  try {
    const userId = req.user.uid;
    const { type = 'all' } = req.query;
    const { limit: limitNum, offset: offsetNum } = clampPagination(req.query, { defaultLimit: 20, maxLimit: 100 });

    // Current user, BOTH connection directions, and the bulk place-count map,
    // all in parallel.
    const [currentUserDoc, outConns, inConns, placeCounts] = await Promise.all([
      db.collection(COLLECTIONS.USERS).doc(userId).get(),
      db.collection(COLLECTIONS.CONNECTIONS).where('userId', '==', userId).get(),
      db.collection(COLLECTIONS.CONNECTIONS).where('connectedUserId', '==', userId).get(),
      getPlaceCountMap()
    ]);

    const currentUserData = currentUserDoc.exists ? currentUserDoc.data() : {};
    const following = new Set(currentUserData.following || []);
    // Everyone who follows the caller. Already in the doc we just read, so
    // telling the client "this person follows you" costs nothing extra — and
    // it is what separates a one-way follow from a mutual one in the UI.
    const myFollowers = new Set(currentUserData.followers || []);
    // Suggestions the caller has explicitly dismissed should never come back.
    const dismissed = new Set(currentUserData.dismissedSuggestions || []);

    // Connection status by the OTHER user's id, from both directions. (The old
    // code only checked connections the user initiated, so half of a user's
    // connections leaked into/were hidden from these lists inconsistently.)
    const connStatus = new Map();
    outConns.docs.forEach((d) => connStatus.set(d.data().connectedUserId, d.data().status));
    inConns.docs.forEach((d) => {
      if (!connStatus.has(d.data().userId)) connStatus.set(d.data().userId, d.data().status);
    });
    const hasActiveConnection = (id) => ['accepted', 'pending'].includes(connStatus.get(id));

    // Each card's followers as the branches read them, so "Followed by
    // people you know" (knownByService) needs no second read for them
    const followersOf = new Map();
    const shape = (doc, discoveryType, extra = {}) => {
      const u = doc.data();
      if (Array.isArray(u.followers)) followersOf.set(doc.id, u.followers);
      const { placesCount, circlesCount } = placeCounts.get(doc.id) || { placesCount: 0, circlesCount: 0 };
      return {
        id: doc.id,
        ...projectPublicUser(u),
        placesCount,
        circlesCount,
        discoveryType,
        isFollowing: following.has(doc.id),
        followsYou: myFollowers.has(doc.id),
        connectionStatus: connStatus.get(doc.id) || 'none',
        ...extra
      };
    };

    // Blocked users (either direction) never appear on any people surface
    const { excludedUserIds } = require('../services/moderationService');
    const blockedSet = excludedUserIds(currentUserData);

    // Every suggestion surface excludes the same groups. Previously only
    // the 'discover' branch filtered out people you already follow, so Popular
    // and Nearby kept offering you people you'd followed weeks ago.
    const isSuggestable = (id) =>
      id !== userId && !dismissed.has(id) && !following.has(id) && !blockedSet.has(id);

    // Candidate ranking is derived from the place-count map (already in
    // memory, 15-min cache) instead of a 500-doc users collection scan per
    // request: every ranked surface here orders by placesCount, and every
    // exclusion filter (self/dismissed/following/blocked/connection) is
    // id-based — so ids are ranked and filtered BEFORE any user doc is read,
    // and only the docs for one page are fetched. Users with zero circles
    // aren't in the map; they ranked at the very bottom of these lists before
    // and never surfaced within a page anyway.
    const rankedIds = [...placeCounts.entries()]
      .sort((a, b) => (b[1].placesCount || 0) - (a[1].placesCount || 0))
      .map(([id]) => id);
    // Small buffer past the page so the followersCount tiebreak (needs the
    // docs) can still reorder around the page boundary.
    const pageWindow = offsetNum + limitNum + 10;

    const fetchDocsByIds = async (ids) => {
      if (ids.length === 0) return [];
      const docs = await db.getAll(...ids.map((id) => db.collection(COLLECTIONS.USERS).doc(id)));
      // App Review and test accounts never surface (services/hiddenAccounts.js)
      return docs.filter((d) => d.exists && !isHiddenAccount(d.data()));
    };

    let users = [];

    if (type === 'popular') {
      // Most active: ranked by places saved. People you already follow are
      // excluded (offering to follow someone you followed last week makes the
      // surface feel broken) — but the CALLER is included, at their honest
      // rank. Seeing yourself among the most active is the progress readout,
      // and the client turns your row's action into "share your profile"
      // instead of a follow button.
      const pageIds = rankedIds
        .filter((id) => id === userId || isSuggestable(id))
        .slice(0, pageWindow);
      // FavCircles' own account is not ranked among people (services/houseAccount.js)
      users = (await fetchDocsByIds(pageIds))
        .filter((d) => !isHouseAccount(d.data()))
        .map((d) => shape(d, 'popular'))
        .sort((a, b) => (b.placesCount - a.placesCount) || ((b.followersCount || 0) - (a.followersCount || 0)));
    } else if (type === 'welcome') {
      // A new user's first people: the people who save places near them,
      // most nearby places first (Wes, 2026-11-25; the order is
      // services/welcomePeople.rankWelcomePeople). "Near" is where a person's
      // PLACES are, not where their phone was last seen: a big map in another
      // state is not a map of this user's city. Everyone listed has a map.
      const localPeople = require('../services/localPeople');
      const welcomePeople = require('../services/welcomePeople');
      const [center, shared] = await Promise.all([
        localPeople.viewerCenter(userId, currentUserData),
        welcomePeople.sharedPlaceSavers(userId)
      ]);
      const localCounts = await localPeople.localSaverCounts(center).catch((error) => {
        console.warn('⚠️ Welcome local counts failed (list continues):', error.message);
        return new Map();
      });
      const placesOf = (id) => ((placeCounts.get(id) || {}).placesCount || 0);
      const eligible = (id) => isSuggestable(id) && !hasActiveConnection(id) && placesOf(id) > 0;
      // Everyone with places here or a place in common, plus the biggest
      // maps as the top-up pool; user docs are read only for these.
      const WELCOME_POOL = 150;
      const relevantIds = [...new Set([...localCounts.keys(), ...shared.keys()])].filter(eligible)
        .sort((a, b) => (localCounts.get(b) || 0) - (localCounts.get(a) || 0))
        .slice(0, WELCOME_POOL);
      const fillerIds = rankedIds.filter((id) => eligible(id) && !relevantIds.includes(id))
        .slice(0, welcomePeople.MIN_WELCOME_PEOPLE * 3);
      const poolDocs = await fetchDocsByIds([...relevantIds, ...fillerIds]);
      const docOf = new Map(poolDocs.map((doc) => [doc.id, doc]));
      const activeBonus = (doc) => {
        const lastActive = doc.data().lastActive ? Date.parse(doc.data().lastActive) : NaN;
        const days = Number.isFinite(lastActive) ? (Date.now() - lastActive) / 86400000 : Infinity;
        return days <= 7 ? 30 : days <= 30 ? 10 : 0;
      };
      const ranked = welcomePeople.rankWelcomePeople(poolDocs.map((doc) => ({
        id: doc.id,
        localCount: localCounts.get(doc.id) || 0,
        placesCount: placesOf(doc.id),
        sharedPlaceName: shared.get(doc.id) || null,
        activeBonus: activeBonus(doc)
      })));
      users = ranked.map((c) => shape(docOf.get(c.id), 'welcome', { suggestionReason: c.reason }));
      // Nobody left to suggest (a tiny town, or everyone with a map is
      // already followed): the sheet must not be blank, so answer with the
      // people followed for them at signup, marked isFollowing, which the
      // app shows as "You're already following" (2026-11-12)
      if (users.length === 0 && following.size > 0) {
        const followedDocs = await fetchDocsByIds([...following].slice(0, 12));
        users = followedDocs.map((doc) => shape(doc, 'welcome', { suggestionReason: 'Followed for you' }));
      }
      console.log(`👋 Welcome people for ${userId}: local savers ${localCounts.size}, shared ${shared.size}, located ${center.isDefault ? 'default' : 'yes'}, answered ${users.length}`);
    } else if (type === 'nearby') {
      // Real geographic proximity — but with an ASSUMED location fallback.
      //
      // Only a handful of users ever grant GPS, so matching on
      // lastKnownLocation alone made "Near you" miss neighbors who simply
      // hadn't shared location. Now everyone's coordinates fall back to the
      // median of the places they save (cached on the user doc), which is
      // where they actually spend time.
      // Candidate pool: the 150 biggest suggestable collections (already
      // ranked by placesCount). Location has to be read per candidate, so the
      // pool is bounded here instead of scanning 500 user docs — and a person
      // with zero saved places has no assumed location and nothing to show on
      // a discovery card anyway.
      const NEARBY_POOL = 150;
      // Suggestions are people you are NOT connected with: an existing
      // connection (or a request either way) drops out here like it does
      // from the engine's list (Wes, 2026-10-29: See all listed connections)
      const poolIds = rankedIds.filter((id) => isSuggestable(id) && !hasActiveConnection(id)).slice(0, NEARBY_POOL);
      const [poolDocs, origin] = await Promise.all([
        fetchDocsByIds(poolIds),
        effectiveCoords(userId, currentUserData)
      ]);

      if (origin) {
        // Locate candidates: GPS ping → fresh cached assumption → compute
        // fresh. The compute budget is small on purpose: each compute is a
        // 40-doc places query + a write-back, but the result is CACHED on the
        // user doc for 7 days — so successive requests work through the tail
        // a few users at a time instead of one request fanning out into
        // hundreds of queries.
        const candidates = poolDocs;
        let computeBudget = 5;

        const located = (await Promise.all(candidates.map(async (d) => {
          const data = d.data();
          const gps = data.lastKnownLocation;
          if (gps && Number.isFinite(gps.latitude) && Number.isFinite(gps.longitude)) {
            return { doc: d, lat: gps.latitude, lng: gps.longitude };
          }
          const cached = data.assumedLocation;
          if (isFreshAssumedLocation(cached)) {
            return Number.isFinite(cached.latitude)
              ? { doc: d, lat: cached.latitude, lng: cached.longitude }
              : null;
          }
          if (((placeCounts.get(d.id) || {}).placesCount || 0) === 0) return null;
          if (computeBudget-- <= 0) return null;
          const assumed = await getAssumedLocation(d.id, data);
          return (assumed && Number.isFinite(assumed.latitude))
            ? { doc: d, lat: assumed.latitude, lng: assumed.longitude }
            : null;
        }))).filter(Boolean);

        // Distance in bands, activity-weighted inside each band: "near" keeps
        // meaning near, but among similarly-near people the big AND active
        // collections lead — a 10-place user who was here this week outranks
        // a 12-place account dormant since last year. Anyone beyond 160 km
        // isn't "near you" at all.
        const activityScore = (doc) => {
          const placesCount = (placeCounts.get(doc.id) || {}).placesCount || 0;
          const lastActive = doc.data().lastActive ? new Date(doc.data().lastActive) : null;
          const daysSince = lastActive ? (Date.now() - lastActive.getTime()) / 86400000 : Infinity;
          const recencyBoost = daysSince <= 7 ? 30 : daysSince <= 30 ? 10 : 0;
          return placesCount + recencyBoost;
        };
        users = located
          .map((x) => {
            const distance = geofire.distanceBetween(
              [origin.latitude, origin.longitude], [x.lat, x.lng]);
            const band = distance <= 2 ? 0 : distance <= 10 ? 1 : distance <= 40 ? 2 : distance <= 160 ? 3 : 4;
            return { ...x, distance, band };
          })
          .filter((x) => x.band < 4)
          .sort((a, b) => (a.band - b.band) || (activityScore(b.doc) - activityScore(a.doc)))
          // Coarse buckets only — an exact distance from a caller-chosen
          // origin let anyone triangulate another user's GPS fix (security
          // audit 2026-10-01). Ranking above still uses the true distance.
          .map((x) => shape(x.doc, 'nearby', { distance: coarseDistanceKm(x.distance) }));
      } else {
        // No coordinates at all for the caller — fall back to the zipcode
        // prefix, which at least groups a metro area together. Same
        // activity-weighted order as the located path (was unsorted).
        const myZip = String(req.query.zipcode || currentUserData.zipcode || '').slice(0, 5);
        const myPrefix = myZip.slice(0, 3);
        if (myPrefix.length === 3) {
          const zipScore = (d) => {
            const placesCount = (placeCounts.get(d.id) || {}).placesCount || 0;
            const lastActive = d.data().lastActive ? new Date(d.data().lastActive) : null;
            const daysSince = lastActive ? (Date.now() - lastActive.getTime()) / 86400000 : Infinity;
            return placesCount + (daysSince <= 7 ? 30 : daysSince <= 30 ? 10 : 0);
          };
          users = poolDocs
            .filter((d) => String(d.data().zipcode || '').slice(0, 3) === myPrefix)
            .sort((a, b) => zipScore(b) - zipScore(a))
            .map((d) => shape(d, 'nearby'));
        }
      }
    } else if (type === 'leaderboard') {
      // The Popular tab: a scorecard, not a suggestion list. Everyone —
      // including people you follow or are connected to — ranked by the size
      // of their collection. Watching people you know climb is the fun.
      // You're on it too ("Where do you land?" — the cell shows your own
      // row as "This is you · Share").
      const pageIds = rankedIds
        .filter((id) => !dismissed.has(id) && !blockedSet.has(id))
        .filter((id) => ((placeCounts.get(id) || {}).placesCount || 0) > 0)
        .slice(0, pageWindow);
      users = (await fetchDocsByIds(pageIds))
        .filter((d) => !isHouseAccount(d.data()))
        .map((d) => shape(d, 'leaderboard'))
        .sort((a, b) => (b.placesCount - a.placesCount) || ((b.followersCount || 0) - (a.followersCount || 0)));
    } else if (type === 'followsYou') {
      // People already following the caller who the caller does not follow
      // back. Highest-intent suggestion there is — the other person has
      // already opted in, so following back is a single tap with no approval
      // step and no chance of rejection.
      // +1 so the final page slice can tell whether more remain (hasMore)
      const pending = [...myFollowers].filter((id) => isSuggestable(id) && !hasActiveConnection(id))
        .slice(0, offsetNum + limitNum + 1);
      if (pending.length > 0) {
        const docs = await db.getAll(...pending.map((id) => db.collection(COLLECTIONS.USERS).doc(id)));
        users = docs.filter((d) => d.exists && !isHiddenAccount(d.data())).map((d) => shape(d, 'followsYou'));
      }
    } else if (type === 'friendsOfFriends') {
      // People you may know, served from the precomputed suggestion doc.
      //
      // The old version walked accepted *connections* only, which is exactly
      // the sparse graph now that Follow is the primary action. The engine
      // traverses the follow graph instead, and also folds in the two taste
      // signals — so this list can now say "also saved Café Mogador" rather
      // than only "friends with X".
      const precomputed = await getSuggestionsFor(userId);

      if (precomputed && precomputed.length > 0) {
        let fresh = precomputed.filter((s) => isSuggestable(s.userId) && !hasActiveConnection(s.userId));
        // Stored suggestions may predate an account being marked as a test
        // account: check the ones this page could show. The same read gives
        // each person's CURRENT name and photo — the suggestion doc's copy is
        // from whenever the nightly job ran (one source for people).
        const pageCandidates = fresh.slice(0, offsetNum + limitNum + 11);
        const current = new Map();
        if (pageCandidates.length > 0) {
          const docs = await db.getAll(
            ...pageCandidates.map((x) => db.collection(COLLECTIONS.USERS).doc(x.userId)),
            { fieldMask: [...HIDDEN_ACCOUNT_FIELDS, 'displayName', 'profilePicture', 'photoURL', 'photoUrl'] }
          );
          const hidden = new Set(docs.filter((d) => !d.exists || isHiddenAccount(d.data())).map((d) => d.id));
          docs.forEach((d) => { if (d.exists) current.set(d.id, d.data()); });
          fresh = fresh.filter((x) => !hidden.has(x.userId));
        }
        users = fresh.slice(0, offsetNum + limitNum + 1).map((s) => ({
          id: s.userId,
          _id: s.userId,
          displayName: nameOf(current.get(s.userId)) || s.displayName,
          profilePicture: photoOf(current.get(s.userId)) || s.profilePicture,
          isVerified: s.isVerified,
          placesCount: s.placesCount,
          circlesCount: s.circlesCount,
          discoveryType: s.signal,
          suggestionReason: s.reason,
          isFollowing: false,
          followsYou: myFollowers.has(s.userId),
          connectionStatus: connStatus.get(s.userId) || 'none'
        }));
      } else {
        // No doc yet (new account, or the nightly job hasn't run). Fall back to
        // a shallow live walk of the follow graph so the section is never empty
        // just because the batch hasn't caught up.
        // The default accounts (Wes, Brittany) follow nearly everyone, so
        // "Followed by Wes" was a random slice of the user base — only people
        // they chose to follow count as a bridge (new-user audit, 2026-10-09)
        const defaults = await require('../services/defaultAccounts').defaultFollowIds(db);
        const viaMap = new Map();
        const followedIds = [...following].filter((id) => !defaults.has(id)).slice(0, 50);
        if (followedIds.length > 0) {
          const followedDocs = await db.getAll(
            ...followedIds.map((id) => db.collection(COLLECTIONS.USERS).doc(id))
          );
          followedDocs.forEach((doc) => {
            if (!doc.exists) return;
            const viaName = doc.data().displayName || 'Someone';
            (doc.data().following || []).forEach((secondHop) => {
              if (!isSuggestable(secondHop) || hasActiveConnection(secondHop)) return;
              if (!viaMap.has(secondHop)) viaMap.set(secondHop, []);
              viaMap.get(secondHop).push(viaName);
            });
          });
        }

        const sorted = [...viaMap.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, offsetNum + limitNum + 1);
        if (sorted.length > 0) {
          const docs = await db.getAll(...sorted.map(([id]) => db.collection(COLLECTIONS.USERS).doc(id)));
          const byId = new Map(docs.filter((d) => d.exists && !isHiddenAccount(d.data())).map((d) => [d.id, d]));
          users = sorted
            .filter(([id]) => byId.has(id))
            .map(([id, via]) => shape(byId.get(id), 'friendsOfFriends', {
              mutualConnectionsCount: via.length,
              mutualConnectionNames: via.slice(0, 3),
              suggestionReason: via.length > 1
                ? `Followed by ${via[0]} + ${via.length - 1} others`
                : `Followed by ${via[0]}`
            }));
        }
      }
    } else if (type === 'following') {
      // People you follow but aren't connected with (and haven't asked yet).
      // Follow is one-way; Connect is the LinkedIn-style "I know them" step,
      // and it was nowhere to be found for exactly these people: every
      // suggestion surface dropped anyone already followed, so the only way
      // to connect was to open each profile (Wes, 2026-10-12). Mutual follows
      // first — they already opted in — then biggest collections.
      const candidateIds = [...following].filter((id) =>
        id !== userId && !dismissed.has(id) && !blockedSet.has(id) && !hasActiveConnection(id));
      const placesOf = (id) => ((placeCounts.get(id) || {}).placesCount || 0);
      const mutual = (id) => (myFollowers.has(id) ? 1 : 0);
      const orderedIds = candidateIds
        .sort((a, b) => (mutual(b) - mutual(a)) || (placesOf(b) - placesOf(a)))
        .slice(0, pageWindow);
      // Merged, deactivated and test accounts drop out in fetchDocsByIds
      const order = new Map(orderedIds.map((id, i) => [id, i]));
      users = (await fetchDocsByIds(orderedIds))
        .map((d) => shape(d, 'following', {
          suggestionReason: myFollowers.has(d.id) ? '👋 You follow each other' : 'You follow them'
        }))
        .sort((a, b) => order.get(a.id) - order.get(b.id));
    } else if (type === 'everyone') {
      // The full "People on FavCircles" list behind Discover's See all:
      // everyone on FavCircles, people with no places yet and people you
      // dismissed included (an X tapped by mistake shouldn't hide someone
      // for good; Wes, 2026-10-01). New-to-you people first, then people you
      // follow but aren't connected with, then people with a request open
      // (now inside each of the tiers below). Each row's
      // button says where you stand. Blocked, merged and test accounts stay
      // out — and so do your connections: a list for finding people has no
      // use for the ones you already have (Wes, 2026-10-29).
      // Order (Wes, 2026-12-10): people you may know, then people near you,
      // then everyone else (services/everyoneRanking).
      const ranking = require('../services/everyoneRanking');
      const { defaultFollowIds } = require('../services/defaultAccounts');
      const [everyone, origin, defaultIds] = await Promise.all([
        // One shared read every few minutes, not one per request
        require('../services/everyoneRoster').everyoneRoster(),
        Promise.resolve().then(() => effectiveCoords(userId, currentUserData)).catch(() => null),
        Promise.resolve().then(() => defaultFollowIds(db)).catch(() => new Set())
      ]);
      const placesOf = (id) => ((placeCounts.get(id) || {}).placesCount || 0);
      // createdAt is an ISO string on most accounts, a Firestore Timestamp on old ones
      const millis = (v) => {
        if (v && typeof v.toMillis === 'function') return v.toMillis();
        return Date.parse(v) || 0;
      };
      // Who follows whom among the people you know: their `following` lists,
      // read once each (bounded), rather than every user's followers
      const known = [...ranking.knownPeople({
        viewerId: userId,
        connectedIds: [...connStatus.entries()].filter(([, st]) => st === 'accepted').map(([id]) => id),
        following: [...following],
        defaultIds,
        excludeIds: blockedSet
      })].slice(0, 300);
      const followingOf = new Map();
      for (let i = 0; i < known.length; i += 100) {
        const refs = known.slice(i, i + 100).map((id) => db.collection(COLLECTIONS.USERS).doc(id));
        // eslint-disable-next-line no-await-in-loop
        const docs = refs.length ? await db.getAll(...refs, { fieldMask: ['following'] }) : [];
        docs.forEach((d) => { if (d.exists) followingOf.set(d.id, d.data().following || []); });
      }
      const coordsOf = (u) => {
        const gps = u.lastKnownLocation;
        if (gps && Number.isFinite(gps.latitude) && Number.isFinite(gps.longitude)) return gps;
        const assumed = u.assumedLocation;
        return assumed && Number.isFinite(assumed.latitude) && Number.isFinite(assumed.longitude) ? assumed : null;
      };
      const candidates = everyone
        .filter((d) => {
          const u = d.data;
          return d.id !== userId && !blockedSet.has(d.id) && !isHiddenAccount(u)
            && connStatus.get(d.id) !== 'accepted';
        })
        .map((d) => {
          const u = d.data;
          return { id: d.id, placesCount: placesOf(d.id), joinedMs: millis(u.createdAt), lastActiveMs: millis(u.lastActive), coords: coordsOf(u) };
        });
      const ranked = ranking.rankEveryone(candidates, {
        origin,
        knownByCount: ranking.countKnownBy(followingOf),
        followsYou: new Set([...myFollowers].filter((id) => !defaultIds.has(id))),
        following,
        pending: new Set([...connStatus.entries()].filter(([, st]) => st === 'pending').map(([id]) => id))
      }).slice(0, pageWindow);
      const order = new Map(ranked.map((r, i) => [r.id, i]));
      const rankOf = new Map(ranked.map((r) => [r.id, r]));
      users = (await fetchDocsByIds(ranked.map((r) => r.id)))
        .map((d) => {
          const r = rankOf.get(d.id);
          const extra = placesOf(d.id) === 0 ? { suggestionReason: '🆕 New here — no places yet' } : {};
          // Near you: a coarse distance only (security audit 2026-10-01)
          if (r && r.tier === 1 && r.distanceKm !== null) extra.distance = coarseDistanceKm(r.distanceKm);
          return shape(d, 'everyone', extra);
        })
        .sort((a, b) => order.get(a.id) - order.get(b.id));
    } else {
      // 'discover' / 'all': people you have NO active connection with and do
      // not follow, ranked by places (new people worth discovering).
      const pageIds = rankedIds
        .filter((id) => isSuggestable(id) && !hasActiveConnection(id))
        .filter((id) => ((placeCounts.get(id) || {}).placesCount || 0) > 0)
        .slice(0, pageWindow);
      users = (await fetchDocsByIds(pageIds))
        .map((d) => shape(d, 'discover'))
        .sort((a, b) => b.placesCount - a.placesCount);
    }

    // Page the ordered result. `offset` is optional — existing clients that
    // send only `limit` get the same first page as before.
    const finalUsers = users.slice(offsetNum, offsetNum + limitNum);
    await Promise.all([
      decorateUserCards(finalUsers),
      decorateKnownBy(finalUsers, {
        viewerId: userId,
        following: [...following],
        connectedIds: [...connStatus.entries()].filter(([, s]) => s === 'accepted').map(([id]) => id),
        excludeIds: blockedSet
      }, { followersOf }).catch((err) => console.warn('knownBy skipped:', err.message))
    ]);
    console.log(`✅ Discovery (${type}): ${finalUsers.length} users (offset ${offsetNum})`);
    res.json({
      success: true,
      users: finalUsers,
      count: finalUsers.length,
      hasMore: users.length > offsetNum + limitNum
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error getting discovery users', fallbackMessage: 'Failed to get discovery users' });
  }
};

// Search users by name, username, or email
const searchUsersAdvanced = async (req, res) => {
  try {
    const userId = req.user.uid;
    const { query, limit = 20 } = req.query;
    
    if (!query || query.length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Search query must be at least 2 characters'
      });
    }
    
    console.log(`🔍 Searching users with query: "${query}"`);
    
    const searchTerm = query.toLowerCase();
    const searchResults = [];
    const processedIds = new Set();
    
    // Name words (indexed tokens, services/userSearchService), plus exact
    // email and username lookups — all three in parallel
    const { findUsersByName } = require('../services/userSearchService');
    const cardFields = ['profilePicture', 'bio', 'username', 'followersCount', 'isVerified'];
    const [byName, emailQuery, usernameQuery] = await Promise.all([
      findUsersByName(searchTerm, { fields: cardFields }),
      query.includes('@')
        ? db.collection(COLLECTIONS.USERS).where('email', '==', searchTerm.trim()).limit(1).get()
        : Promise.resolve({ docs: [] }),
      db.collection(COLLECTIONS.USERS).where('username', '==', searchTerm.trim()).limit(1).get()
    ]);

    // Exact email/username matches lead; then name matches by relevance
    const { searchRelevanceRank } = require('../services/publicProjection');
    const take = (id, data, matchType) => {
      if (id === userId || processedIds.has(id)) return;
      processedIds.add(id);
      searchResults.push({ id, ...data, matchType });
    };
    emailQuery.docs.forEach(doc => take(doc.id, doc.data(), 'email'));
    usernameQuery.docs.forEach(doc => take(doc.id, doc.data(), 'username'));
    byName
      .map(user => ({ user, rank: searchRelevanceRank(user, searchTerm.trim()) }))
      .sort((a, b) => a.rank - b.rank || (a.user.displayName || '').localeCompare(b.user.displayName || ''))
      .forEach(({ user }) => {
        const { id, ...data } = user;
        take(id, data, 'name');
      });

    // Get connection status and the bulk place-count map
    const [connectionsSnapshot, currentUserDoc, placeCounts] = await Promise.all([
      db.collection(COLLECTIONS.CONNECTIONS)
        .where('userId', '==', userId)
        .get(),
      db.collection(COLLECTIONS.USERS).doc(userId).get(),
      getPlaceCountMap()
    ]);
    
    const connections = new Map();
    connectionsSnapshot.forEach(doc => {
      const conn = doc.data();
      connections.set(conn.connectedUserId, conn.status);
    });
    
    const currentUserData = currentUserDoc.data() || {};
    const userFollowing = new Set(currentUserData.following || []);
    // Blocked either way never appears in search (security audit 2026-10-01)
    const { excludedUserIds } = require('../services/moderationService');
    const blockedForSearch = excludedUserIds(currentUserData);
    
    // Enrich search results with additional data. Counts come from the bulk
    // map (15-min cache) — the old per-result circles query ran SERIALLY, up
    // to ~52 sequential Firestore round trips per search keystroke.
    const enrichedResults = [];
    for (const user of searchResults) {
      if (blockedForSearch.has(user.id)) continue;
      if (isHiddenAccount(user)) continue; // App Review and test accounts
      const { placesCount, circlesCount } = placeCounts.get(user.id) || { placesCount: 0, circlesCount: 0 };

      enrichedResults.push({
        id: user.id,
        // No email, even on an exact email match: the searcher already knows
        // what they typed, and `matchedBy: 'email'` says that's why this card
        // is here. Echoing the stored address back confirmed it verbatim
        // (security audit 2026-10-01).
        displayName: user.displayName,
        profilePicture: user.profilePicture,
        bio: user.bio,
        username: user.username,
        placesCount,
        circlesCount,
        followersCount: user.followersCount || 0,
        connectionStatus: connections.get(user.id) || 'none',
        isFollowing: userFollowing.has(user.id),
        matchType: user.matchType,
        matchedBy: user.matchType,
        isVerified: user.isVerified || false
      });
    }
    
    // Order was set above: exact email/username, then name relevance
    
    // Clamp the client's ?limit (security audit 2026-10-01)
    const finalResults = enrichedResults.slice(0, clampPagination({ limit }, { defaultLimit: 20, maxLimit: 50 }).limit);
    
    console.log(`✅ Found ${finalResults.length} users matching "${query}"`);
    
    res.json({
      success: true,
      users: finalResults,
      count: finalResults.length,
      query
    });
    
  } catch (error) {
    sendServiceError(res, error, { log: 'Error searching users', fallbackMessage: 'Failed to search users' });
  }
};

// Update user's last known location
const updateUserLocation = async (req, res) => {
  try {
    const userId = req.user.uid;
    const { latitude, longitude } = req.body;
    
    if (!latitude || !longitude) {
      return res.status(400).json({
        success: false,
        message: 'Latitude and longitude are required'
      });
    }
    
    const lat = parseFloat(latitude);
    const lng = parseFloat(longitude);
    
    // Generate geohash for location-based queries
    const hash = geofire.geohashForLocation([lat, lng]);
    
    await db.collection(COLLECTIONS.USERS).doc(userId).update({
      lastKnownLocation: {
        latitude: lat,
        longitude: lng,
        timestamp: new Date().toISOString()
      },
      geohash: hash
    });
    
    console.log(`📍 Updated location for user ${userId}: ${lat}, ${lng}`);
    
    res.json({
      success: true,
      message: 'Location updated successfully'
    });
    
  } catch (error) {
    sendServiceError(res, error, { log: 'Error updating user location', fallbackMessage: 'Failed to update location' });
  }
};

// Dismiss a suggested user so they stop being offered. Without this the same
// faces reappear in Discover forever, which reads as the list being broken.
const dismissSuggestion = async (req, res) => {
  try {
    const userId = req.user.uid;
    const targetUserId = req.body.userId;

    if (!targetUserId) {
      return res.status(400).json({ success: false, message: 'userId is required' });
    }

    await db.collection(COLLECTIONS.USERS).doc(userId).update({
      dismissedSuggestions: FieldValue.arrayUnion(targetUserId)
    });

    res.json({ success: true, message: 'Suggestion dismissed' });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error dismissing suggestion', fallbackMessage: 'Failed to dismiss suggestion' });
  }
};

module.exports = {
  getDiscoverUsers,
  searchUsersAdvanced,
  updateUserLocation,
  dismissSuggestion
};