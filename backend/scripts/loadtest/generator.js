#!/usr/bin/env node
// backend/scripts/loadtest/generator.js
//
// Simulates phones with the FavCircles app open, against the STAGING server.
//
//   node scripts/loadtest/generator.js --project <staging-project-id> \
//     --target https://circles-backend-staging-....run.app \
//     --stages 5000:5m,20000:10m,50000:10m
//
// Each simulated phone is a different signed-in person (mint-users.js) and
// does what a real one does (lib/cadence.js): the launch burst, ONE
// live-updates stream held open and reconnected when the server ends it,
// the polls that back the stream up, a screen now and then, a rare write.
// A phone whose stream is refused falls back to the faster no-stream polling
// and retries with the app's backoff, which is exactly what makes a full
// server fuller.
//
// The stream is the point: each open app holds one of an instance's request
// slots for as long as it is open, so the number of streams the service can
// hold (requests per instance x instances) is the real ceiling. A load test
// that only sends requests measures something else.
//
// It refuses to start unless the target is the staging copy: production
// hosts are refused by name, and the server's own /readiness must say it is
// a load-test target on the project given by --project (lib/guard.js).
//
// Options
//   --stages users:hold[:ramp],...   the run (lib/stages.js); --ramp 2m is the default climb
//   --shard i/n            this process simulates phones i, i+n, i+2n...; run n of them
//                          (same --stages on each) on one or several machines
//   --session 5m           how long an app stays open on average before it is closed and
//                          launched again (more launches = more bursts); 0 = never closed
//   --screens-per-hour 20  screens a person opens per hour of open app
//   --writes-per-hour 0.5  messages sent / places liked per hour of open app
//   --phones-per-connection 8        lib/transport.js
//   --request-timeout 30s  --report 10s  --tokens <file>  --out <file>
// Results: one line per --report interval, a table at the end, and a JSON
// file per shard that merge-results.js adds together.
const fs = require('fs');
const path = require('path');
const { monitorEventLoopDelay } = require('perf_hooks');
const guard = require('./lib/guard');
const stages = require('./lib/stages');
const cadence = require('./lib/cadence');
const { Stats, intervalLine, summaryTable } = require('./lib/stats');
const { Transport } = require('./lib/transport');
const { Phone } = require('./lib/phone');

function loadTokens(file, needed) {
  if (!fs.existsSync(file)) throw new guard.GuardError(`${file} not found. Run mint-users.js first (or pass --tokens).`);
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  // Every phone must be a different person: phones sharing one account share
  // its cached identity, its listeners and its rate limit, and the load on
  // the server is a fraction of what the same number of real people make.
  if (lines.length < needed) {
    throw new guard.GuardError(`The run peaks at ${needed} phones but ${file} has ${lines.length} people. Mint at least ${needed} (a person is never simulated twice).`);
  }
  return lines;
}

async function main() {
  const args = guard.parseArgs(process.argv.slice(2));
  if (args.help) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 42).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); return; }
  const project = guard.assertStagingProject(args.project);
  const target = guard.assertTargetAllowed(args.target);
  const plan = stages.parseStages(args.stages, args.ramp || '2m');
  const shard = stages.parseShard(args.shard);
  const peak = stages.peakUsers(plan);
  const runMs = stages.totalMs(plan);
  const sessionMs = args.session === undefined ? 5 * 60000 : stages.parseDuration(args.session);
  const reportMs = stages.parseDuration(args.report || '10s');
  const options = {
    screensPerHour: args['screens-per-hour'] === undefined ? 20 : Number(args['screens-per-hour']),
    writesPerHour: args['writes-per-hour'] === undefined ? 0.5 : Number(args['writes-per-hour'])
  };
  const dir = guard.dataDir(project, args['data-dir']);
  const tokens = loadTokens(args.tokens ? path.resolve(args.tokens) : path.join(dir, 'tokens.jsonl'), peak);
  const person = (j) => JSON.parse(tokens[stages.shardMember(j, shard)]);
  const outFile = args.out ? path.resolve(args.out) : path.join(dir, `results-${new Date().toISOString().replace(/[:.]/g, '-')}-shard${shard.index + 1}of${shard.of}.json`);

  const transport = new Transport(target, {
    phonesPerConnection: Number(args['phones-per-connection'] || 8),
    requestTimeoutMs: stages.parseDuration(args['request-timeout'] || '30s')
  });
  const stats = new Stats();

  // --- before anything is sent: is this really staging, and are we really signed in? ---
  const ready = await transport.request(0, { path: '/readiness', wantBody: true });
  if (ready.error || !ready.body) throw new guard.GuardError(`${target.origin}/readiness did not answer (status ${ready.status || ready.error}). Is this the staging service, deployed by deploy-staging.sh?`);
  guard.assertReadinessIsStaging(ready.body, project);
  const first = person(0);
  const me = await transport.request(0, { path: '/api/users/me', token: first.token });
  if (me.status !== 200) {
    throw new guard.GuardError(`The first simulated person could not sign in (GET /api/users/me answered ${me.status || me.error}). The tokens must be minted with the JWT_SECRET staging runs with, for people that exist in its database.`);
  }
  // Does the first person have anything? If not, the data was not seeded (or
  // the answer's shape changed) and every phone would do only the cheap requests.
  const mine = await transport.request(0, { path: '/api/circles', token: first.token, wantBody: true });
  if (cadence.learnIds('circles', mine.body).circles.length === 0) {
    if (!args['allow-empty']) throw new guard.GuardError('The first simulated person has no circles (GET /api/circles). Run seed.js first; a test on empty accounts measures nothing. (--allow-empty runs anyway.)');
    console.warn('⚠️ The first simulated person has no circles: this run measures empty accounts.');
  }
  console.log(`Target: ${target.origin} (project ${ready.body.projectId}, revision ${ready.body.revision || '?'}): staging, on Firestore.`);
  console.log(`Run: ${args.stages}  peak ${peak} phones, ${Math.round(runMs / 60000)} min. Shard ${shard.index + 1}/${shard.of}: up to ${stages.shardShare(peak, shard)} phones here.`);
  console.log(`Each phone: launch burst (median ${cadence.LAUNCH_MEDIAN} requests), 1 stream, polls, ${options.screensPerHour} screens/h, ${options.writesPerHour} writes/h, app open ${sessionMs ? `${Math.round(sessionMs / 1000)} s on average` : 'for the whole run'}.\n`);

  // --- the run ------------------------------------------------------------------------
  const phones = []; // index j -> Phone or undefined
  let phonesOpen = 0; let streamsOpen = 0; let launches = 0;
  const lag = monitorEventLoopDelay({ resolution: 20 });
  lag.enable();
  const started = Date.now();
  // A phone between sessions is closed on purpose: not reopened before this time
  const pausedUntil = new Map();
  const isRelaunching = (j) => pausedUntil.get(j) > Date.now();

  const launch = (j) => {
    const who = person(j);
    const phone = new Phone({
      id: j, token: who.token, lat: who.lat, lng: who.lng, transport, stats, options,
      onStreamChange: (delta) => { streamsOpen += delta; }
    });
    phones[j] = phone;
    phonesOpen += 1; launches += 1;
    phone.launch();
    if (sessionMs > 0) {
      // The app is closed after a while and opened again a moment later:
      // the same number of phones are open, but launches keep happening
      const openFor = -Math.log(1 - Math.random() * 0.999) * sessionMs;
      phone.leave = setTimeout(() => {
        if (phones[j] !== phone) return;
        // Closed for a few seconds; the steering below opens it again after that
        pausedUntil.set(j, Date.now() + 1000 + Math.random() * 4000);
        close(j);
      }, Math.max(15000, openFor));
    }
  };
  const close = (j) => {
    const phone = phones[j];
    if (!phone) return;
    clearTimeout(phone.leave);
    phone.close();
    phones[j] = undefined;
    phonesOpen -= 1;
  };
  const wanted = () => stages.shardShare(stages.targetAt(plan, Date.now() - started), shard);

  // Four times a second: open or close phones to match the plan. A climb is
  // spread by the plan itself, so launches never arrive in one lump.
  const steer = setInterval(() => {
    const want = wanted();
    for (let j = 0; j < want; j++) if (!phones[j] && !isRelaunching(j)) launch(j);
    for (let j = phones.length - 1; j >= want; j--) if (phones[j]) close(j);
  }, 250);

  let last = stats.snapshot(); let lastAt = started;
  const intervals = [];
  const report = setInterval(() => {
    const now = Date.now();
    const delta = stats.since(last);
    const seconds = (now - lastAt) / 1000;
    const loopLagMs = lag.percentile(99) / 1e6;
    lag.reset();
    const elapsedS = (now - started) / 1000;
    console.log(intervalLine({ elapsedS, wantOpen: wanted(), phonesOpen, streamsOpen, delta, seconds, loopLagMs }));
    const t = delta.totals();
    intervals.push({ elapsedS: Math.round(elapsedS), phonesOpen, streamsOpen, seconds, outcomes: t.outcomes, p50: t.latency.percentile(0.5), p95: t.latency.percentile(0.95), p99: t.latency.percentile(0.99), streams: delta.streams, loopLagMs: Math.round(loopLagMs) });
    last = stats.snapshot(); lastAt = now;
  }, reportMs);

  let finishing = false;
  const finish = (why) => {
    if (finishing) return;
    finishing = true;
    clearInterval(steer); clearInterval(report);
    const seconds = (Date.now() - started) / 1000;
    const peakStreams = intervals.reduce((n, i) => Math.max(n, i.streamsOpen), streamsOpen);
    for (let j = 0; j < phones.length; j++) close(j);
    transport.close();
    console.log(`\n${why}. ${Math.round(seconds)} s, ${launches} app launches, most streams open at once: ${peakStreams}, connections made: ${transport.connects}.\n`);
    console.log(summaryTable(stats, seconds));
    fs.writeFileSync(outFile, JSON.stringify({
      project, target: target.origin, revision: ready.body.revision || null, stages: args.stages, shard: `${shard.index + 1}/${shard.of}`,
      startedAt: new Date(started).toISOString(), seconds, launches, peakStreams, options: { ...options, sessionMs }, intervals, stats
    }));
    console.log(`\nSaved: ${outFile}`);
    if (shard.of > 1) console.log(`Add the shards together: node scripts/loadtest/merge-results.js ${path.join(path.dirname(outFile), 'results-*.json')}`);
    process.exit(0);
  };
  setTimeout(() => finish('Run complete'), runMs);
  process.on('SIGINT', () => finish('Stopped (Ctrl-C)'));
  process.on('SIGTERM', () => finish('Stopped'));
}

guard.run(main);
