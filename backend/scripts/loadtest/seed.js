#!/usr/bin/env node
// backend/scripts/loadtest/seed.js
//
// Gives the simulated people (mint-users.js) the data real people have, in
// the STAGING Firestore, so each endpoint does the work it does in
// production. An empty account answers every request from one small read;
// a load test on empty accounts measures a server that does not exist.
//
//   node scripts/loadtest/seed.js --project <staging-project-id> --users 50000
//
// What is written, in the shapes the server itself writes (its own model
// functions build every document):
//   venues         globalPlaces: the shared record, a pool per city
//   graph          connections (one accepted document per pair, some still
//                  pending) and each person's following / followers lists
//   saves          circles, places (linked to their venue, with geohashes),
//                  and the "added a place" activity rows of recent saves
//   conversations  direct conversations between connected people + messages
//   notifications  bell rows, some unread
//   moments        placeVideos rows marked ready (no files behind them)
//
// Sizes are long-tailed (lib/population.js): most people have a little, a
// few have a great deal. Change them with --connections-median,
// --circles-median, --places-median, --venues-per-city, --conversation-share,
// --messages-median, --notifications-median, --moment-share.
//
// Resumable: every document id is derived from the seed, so writing one
// twice changes nothing, and a checkpoint file remembers how far each phase
// got. --phase a,b runs only those; --restart ignores the checkpoint.
// Refuses the production project (lib/guard.js). Use the same --users and
// --seed as mint-users.js.
const fs = require('fs');
const path = require('path');
const guard = require('./lib/guard');
const { createPopulation, stableId, rng, longTail, CITIES, daysAgo } = require('./lib/population');

const PHASES = ['venues', 'graph', 'saves', 'conversations', 'notifications', 'moments'];
const MESSAGES = ['Have you been here yet?', 'Adding this to my list', 'Saturday?', 'That patio is great', 'Thanks for the tip!', 'On my way', 'We should go back', 'Ha, yes', 'Booked for 7', 'Try the tacos'];
const NOTIFICATIONS = [
  ['place_like', (name) => [`${name} liked a place you saved`, 'Tap to see it']],
  ['new_follower', (name) => [`${name} started following you`, 'See their circles']],
  ['connection_accepted', (name) => [`${name} accepted your request`, 'You are now connected']],
  ['place_comment', (name) => [`${name} commented on your place`, 'Worth the wait.']]
];

async function main(argv = process.argv.slice(2)) {
  const args = guard.parseArgs(argv);
  if (args.help) {
    console.log(`Usage: seed.js --project <staging-id> --users <n> [--seed favcircles] [--phase ${PHASES.join(',')}] [--restart] [--dry-run]\n  sizes: --connections-median 3 --circles-median 2 --places-median 6 --venues-per-city 2500 --conversation-share 0.3 --messages-median 8 --notifications-median 10 --moment-share 0.08`);
    return;
  }
  const project = guard.assertStagingProject(args.project);
  guard.loadStagingEnv(project, args['env-file'] ? path.resolve(args['env-file']) : undefined);
  const users = Number(args.users);
  if (!Number.isInteger(users) || users < 2) throw new guard.GuardError('--users must be the number given to mint-users.js.');
  const num = (name, fallback) => (args[name] === undefined ? fallback : Number(args[name]));
  const size = {
    connectionsMedian: num('connections-median', 3), circlesMedian: num('circles-median', 2), placesMedian: num('places-median', 6),
    venuesPerCity: num('venues-per-city', 2500), conversationShare: num('conversation-share', 0.3), messagesMedian: num('messages-median', 8),
    notificationsMedian: num('notifications-median', 10), momentShare: num('moment-share', 0.08)
  };
  const seed = String(args.seed || 'favcircles');
  const phases = args.phase ? String(args.phase).split(',') : PHASES;
  phases.forEach((p) => { if (!PHASES.includes(p)) throw new guard.GuardError(`Unknown phase ${p}. Phases: ${PHASES.join(', ')}`); });
  const population = createPopulation({ seed, users, venuesPerCity: size.venuesPerCity });
  const dir = guard.dataDir(project, args['data-dir']);
  const checkpointFile = path.join(dir, `seed-checkpoint-${seed}-${users}.json`);
  const checkpoint = !args.restart && fs.existsSync(checkpointFile) ? JSON.parse(fs.readFileSync(checkpointFile, 'utf8')) : {};
  const dryRun = Boolean(args['dry-run']);
  const now = Date.now();

  console.log(`Project: ${project} (staging). People: ${users}. Phases: ${phases.join(', ')}${dryRun ? '  [dry run: nothing is written]' : ''}`);

  let db = null; let admin = null; let models = null; let globalModel = null; let writer = null;
  if (!dryRun) {
    ({ db, admin } = guard.initStagingFirestore(project, { credentials: args.credentials }));
    // Only now: these bind to whatever Firebase app exists
    models = require('../../models/FirestoreModels');
    globalModel = require('../../models/GlobalPlace');
    writer = db.bulkWriter();
    writer.onWriteError((error) => {
      if (error.failedAttempts < 6) return true;
      console.error(`  write failed for good: ${error.documentRef.path}: ${error.message}`);
      return false;
    });
  }
  const counts = {};
  let failures = 0;
  const put = (kind, collection, id, data, options) => {
    counts[kind] = (counts[kind] || 0) + 1;
    if (dryRun) return;
    const ref = db.collection(collection).doc(id);
    (options ? writer.set(ref, data, options) : writer.set(ref, data)).catch(() => { failures += 1; });
  };

  /** Runs `each(i)` for i in [start, total), saving progress every `step`. */
  async function inSteps(phase, total, step, each) {
    const start = Math.min(total, (checkpoint[phase] && checkpoint[phase].next) || 0);
    if (start >= total) { console.log(`${phase}: already done`); return; }
    if (start > 0) console.log(`${phase}: resuming at ${start}`);
    for (let i = start; i < total; i++) {
      each(i);
      if ((i + 1) % step === 0 || i + 1 === total) {
        if (!dryRun) {
          await writer.flush();
          checkpoint[phase] = { next: i + 1, total };
          fs.writeFileSync(checkpointFile, JSON.stringify(checkpoint, null, 2));
        }
        console.log(`  ${phase}: ${i + 1} / ${total}`);
      }
    }
  }
  const C = models ? models.COLLECTIONS : { USERS: 'users', CIRCLES: 'circles', PLACES: 'places', CONNECTIONS: 'connections', CONVERSATIONS: 'conversations', MESSAGES: 'messages', NOTIFICATIONS: 'notifications', ACTIVITIES: 'activities', PLACE_VIDEOS: 'placeVideos' };
  const point = (v) => ({ type: 'Point', coordinates: [v.lng, v.lat] });

  // --- venues: the shared record of each place ---------------------------------
  if (phases.includes('venues')) {
    const total = CITIES.length * size.venuesPerCity;
    await inSteps('venues', total, 2000, (k) => {
      const v = population.venue(Math.floor(k / size.venuesPerCity), k % size.venuesPerCity);
      if (dryRun) { counts.globalPlaces = (counts.globalPlaces || 0) + 1; return; }
      const created = daysAgo(200 + (k % 300), now);
      put('globalPlaces', 'globalPlaces', v.id, {
        ...globalModel.createGlobalPlace({
          name: v.name, address: v.address, location: point(v), category: v.category,
          // No Google id: nothing on staging may look a venue up at Google
          deduplicationKey: `manual:${v.name.toLowerCase().replace(/[^\w]/g, '')}:${v.address.toLowerCase().replace(/[^\w\s,]/g, '')}`,
          rating: v.rating, userRatingsTotal: v.ratings, priceLevel: v.priceLevel,
          city: v.city.name, stateCode: v.city.state, cityKey: `${v.city.name.toLowerCase()}|${v.city.state}`, country: 'United States', countryCode: 'US',
          categorySource: 'manual'
        }),
        // Likes and comment counts live here (CLAUDE.md, place data model);
        // a like updates this document, so it must have the fields
        likes: [], likesCount: 0, commentsCount: 0,
        createdAt: created, updatedAt: created, loadTest: true
      });
    });
  }

  // --- graph: who is connected to whom -----------------------------------------
  let graph = null;
  const needGraph = phases.some((p) => ['graph', 'conversations', 'notifications'].includes(p));
  if (needGraph) {
    console.log('Working out who knows whom...');
    graph = population.buildGraph(size.connectionsMedian);
    const degrees = graph.neighbours.map((n) => n.length).sort((a, b) => a - b);
    console.log(`  ${graph.pairs.length} pairs; connections per person: median ${degrees[Math.floor(users / 2)]}, p90 ${degrees[Math.floor(users * 0.9)]}, most ${degrees[users - 1]}`);
  }
  if (phases.includes('graph')) {
    // One document per pair (the server never writes one per direction).
    // 1 in 20 is still waiting for an answer.
    const isPending = (k) => k % 20 === 19;
    await inSteps('graph.connections', graph.pairs.length, 5000, (k) => {
      const [low, high, requester] = graph.pairs[k];
      const from = population.user(requester); const to = population.user(requester === low ? high : low);
      const age = Math.floor(rng(`${seed}:pair:${low}:${high}`)() * Math.min(from.daysOld, to.daysOld));
      const base = dryRun ? {} : models.createConnection(from.uid, to.uid);
      const pending = isPending(k);
      put('connections', C.CONNECTIONS, stableId('conn', seed, low, high), {
        ...base, status: pending ? 'pending' : 'accepted',
        createdAt: daysAgo(age + 1, now), acceptedAt: pending ? null : daysAgo(age, now), updatedAt: daysAgo(age, now), loadTest: true
      });
    });
    // What accepting writes on both people: they follow each other. The feed,
    // the map and Moments all read `following` to decide whose things to show.
    const accepted = Array.from({ length: users }, () => []);
    graph.pairs.forEach(([low, high], k) => { if (!isPending(k)) { accepted[low].push(high); accepted[high].push(low); } });
    await inSteps('graph.people', users, 2000, (i) => {
      const ids = accepted[i].map((j) => population.user(j).uid);
      put('userGraphUpdates', C.USERS, population.user(i).uid, {
        following: ids, followers: ids, connections: ids,
        followingCount: ids.length, followersCount: ids.length, connectionsCount: ids.length
      }, { merge: true });
    });
  }

  // --- saves: circles, places, and the activity they made -----------------------
  if (phases.includes('saves')) {
    await inSteps('saves', users, 500, (i) => {
      const me = population.user(i);
      const circles = population.circlesOf(i, size);
      circles.forEach((circle) => {
        const created = daysAgo(circle.daysOld, now);
        const live = circle.places;
        if (!dryRun) {
          put('circles', C.CIRCLES, circle.id, {
            ...models.createCircle({
              name: circle.name, privacy: circle.privacy, category: 'food',
              // The lists read places through this array: a save missing from it is invisible
              places: live.map((p) => p.id), placesCount: live.length
            }, me.uid),
            createdAt: created, updatedAt: created, loadTest: true
          });
        } else counts.circles = (counts.circles || 0) + 1;
        live.forEach((place) => {
          const saved = daysAgo(place.daysOld, now, (place.order % 24) / 24);
          if (!dryRun) {
            put('places', C.PLACES, place.id, {
              ...models.createPlace({
                name: place.venue.name, address: place.venue.address, location: point(place.venue),
                category: place.venue.category, privateNotes: place.note
              }, circle.id, me.uid),
              // Every save points at its venue (ensureGlobalPlaceLink); one without
              // the link makes the server create a venue on first read
              globalPlaceId: place.venue.id,
              createdAt: saved, updatedAt: saved, loadTest: true
            });
          } else counts.places = (counts.places || 0) + 1;
          // The feed shows the last few weeks; older saves made rows long since scrolled away
          if (place.daysOld <= 45 && circle.privacy !== 'private') {
            put('activities', C.ACTIVITIES, stableId('act', seed, place.id), dryRun ? {} : {
              type: 'place_added', actorId: me.uid, targetType: 'place', targetId: place.id, targetName: place.venue.name,
              circleId: circle.id, circleName: circle.name,
              metadata: {
                comment: null, commentId: null, placePhoto: null, placeAddress: place.venue.address, placeId: place.id,
                globalPlaceId: place.venue.id, message: null, placePrivacy: 'followCircle',
                latitude: place.venue.lat, longitude: place.venue.lng, placeCategory: place.venue.category,
                placeName: place.venue.name, ownerOnly: false, isPrivate: false, companions: []
              },
              // The feed orders and filters on this as a Firestore time, not text
              timestamp: admin.firestore.Timestamp.fromDate(new Date(saved)),
              viewers: [], reactionCount: 0, commentCount: 0, loadTest: true
            });
          }
        });
      });
      put('userCircleOrder', C.USERS, me.uid, { circleOrder: circles.map((c) => c.id) }, { merge: true });
    });
  }

  // --- conversations and their messages ------------------------------------------
  if (phases.includes('conversations')) {
    await inSteps('conversations', graph.pairs.length, 2000, (k) => {
      const [low, high] = graph.pairs[k];
      const random = rng(`${seed}:chat:${low}:${high}`);
      if (k % 20 === 19 || random() >= size.conversationShare) return;
      const a = population.user(low); const b = population.user(high);
      const conversationId = stableId('convo', seed, low, high);
      const count = longTail(random, size.messagesMedian, 300, 1);
      const lastDay = Math.floor(random() * 60);
      let last = null;
      for (let m = 0; m < count; m++) {
        const sender = random() < 0.5 ? a : b;
        // oldest first; the last one lands `lastDay` days ago
        const at = new Date(now - lastDay * 86400000 - (count - 1 - m) * (3600000 * (1 + random() * 20))).toISOString();
        const content = MESSAGES[Math.floor(random() * MESSAGES.length)];
        last = { sender, at, content };
        put('messages', C.MESSAGES, stableId('msg', seed, conversationId, m), dryRun ? {} : {
          ...models.createMessage({ type: 'text', content, readBy: [a.uid, b.uid] }, conversationId, sender.uid),
          createdAt: at, loadTest: true
        });
      }
      // 1 conversation in 6 has something unread for whoever did not speak last
      const reader = last.sender === a ? b : a;
      const unread = random() < 1 / 6 ? 1 + Math.floor(random() * 3) : 0;
      put('conversations', C.CONVERSATIONS, conversationId, dryRun ? {} : {
        ...models.createConversation({
          type: 'direct', participants: [a.uid, b.uid], createdBy: a.uid,
          lastMessage: last.content, lastMessageTime: last.at, lastMessageSenderId: last.sender.uid, lastMessageSenderName: last.sender.displayName,
          unreadCounts: { [a.uid]: 0, [b.uid]: 0, [reader.uid]: unread }
        }),
        lastMessageType: 'text', updatedAt: last.at, loadTest: true
      });
    });
  }

  // --- the bell ------------------------------------------------------------------
  if (phases.includes('notifications')) {
    await inSteps('notifications', users, 1000, (i) => {
      const me = population.user(i);
      const friends = graph.neighbours[i];
      if (friends.length === 0) return;
      const random = rng(`${seed}:bell:${i}`);
      const count = longTail(random, size.notificationsMedian, 400, 0);
      for (let n = 0; n < count; n++) {
        const from = population.user(friends[Math.floor(random() * friends.length)]);
        const [type, words] = NOTIFICATIONS[Math.floor(random() * NOTIFICATIONS.length)];
        const [title, body] = words(from.displayName);
        const days = Math.pow(random(), 2) * 90;
        put('notifications', C.NOTIFICATIONS, stableId('bell', seed, i, n), dryRun ? {} : {
          ...models.createNotification({ userId: me.uid, type, title, body, data: { fromUserId: from.uid, fromUserName: from.displayName, type } }),
          // Recent ones are the unread ones
          read: !(days < 4 && random() < 0.5), createdAt: daysAgo(days, now), loadTest: true
        });
      }
    });
  }

  // --- Moments: the rows only, no files ---------------------------------------------
  if (phases.includes('moments')) {
    await inSteps('moments', users, 2000, (i) => {
      const random = rng(`${seed}:moments:${i}`);
      if (random() >= size.momentShare) return;
      const me = population.user(i);
      const count = longTail(random, 3, 60, 1);
      for (let m = 0; m < count; m++) {
        const venue = population.pickVenue(random, CITIES.indexOf(me.city));
        const at = daysAgo(Math.pow(random(), 2) * 120, now);
        const id = stableId('moment', seed, i, m);
        // .invalid: a phone would fail to load these, and nothing here loads them
        const file = `https://media.loadtest.invalid/videos/${me.uid}/${id}`;
        put('placeVideos', C.PLACE_VIDEOS, id, dryRun ? {} : {
          ...models.createPlaceVideo({
            placeId: venue.id, placeName: venue.name, contentType: 'photo', title: '', description: MESSAGES[m % MESSAGES.length],
            thumbnailUrl: `${file}_thumb.jpg`, previewUrl: `${file}.jpg`, fileSize: 240000,
            visibility: random() < 0.6 ? 'followers' : random() < 0.5 ? 'public' : 'network'
          }, me.uid),
          globalPlaceId: venue.id, uploadStatus: 'ready', uploadProgress: 100, createdAt: at, updatedAt: at, loadTest: true
        });
      }
    });
  }

  if (!dryRun) await writer.close();
  console.log('\nDocuments written this run:');
  Object.entries(counts).forEach(([kind, n]) => console.log(`  ${kind.padEnd(18)} ${n}`));
  if (failures > 0) { console.error(`\n${failures} writes failed. Run again: finished work is skipped, and writing a document twice is harmless.`); process.exitCode = 1; }
  else if (!dryRun) console.log(`\nDone. Checkpoint: ${checkpointFile}`);
}

if (require.main === module) guard.run(main);
module.exports = { main };
