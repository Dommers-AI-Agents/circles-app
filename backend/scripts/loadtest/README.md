# Load testing the FavCircles backend on staging

Goal: find out how many phones with the app open the backend can hold, at
5,000 / 20,000 / 50,000 at once, on a copy that cannot touch production data
or reach a real person.

Nothing here runs against production. Every script refuses the production
project (`circles-app-83b67`) and the production hosts, reads only
`backend/.env.staging`, and the generator will not start until the server it
is pointed at says, on `/readiness`, that it is the staging project.

**Never start the real server on a laptop to try any of this.** `node
server.js` loads the production `.env`. To try the generator itself, use the
stub (`stub-server.js`, at the end).

Use Node 24 for everything here (Node 26 breaks `jsonwebtoken`):

    export PATH="/opt/homebrew/opt/node@24/bin:$PATH"

## What is being measured

Each open app holds one live-updates stream (`GET /api/sse/stream`). A stream
is a request that stays open, so it occupies one of an instance's request
slots for as long as the app is open. That is the ceiling:

    streams the service can hold = requests per instance x instances

Production today: 20 x 100 = **2,000**. So with production's settings the
5,000 run is expected to fill at about 2,000 streams and refuse the rest;
that is the result, not a failed test. Reaching 20,000 or 50,000 needs more
instances, more requests per instance, or both (the experiment below).

| Phones | at 20 per instance | at 40 | at 80 |
|-------:|-------------------:|------:|------:|
|  5,000 |  250 instances     |   125 |    63 |
| 20,000 |  1,000             |   500 |   250 |
| 50,000 |  2,500             | 1,250 |   625 |

(Streams only. Leave 10-20% of each instance's slots for ordinary requests.)

## The runbook, in order

### 1. Create the staging Firebase project (the one manual step)

Staging must be its own project: the server uses a project's default
Firestore database, so a second database inside the production project
would not be used.

1. Firebase console → Add project. Pick an id you will recognise, for example
   `favcircles-staging`. Do not enable Analytics.
2. Billing: attach the billing account (Blaze). Cloud Run needs it.
3. Firestore → Create database → **production mode** (locked), location
   **the same as production's** (check production's in its console; a
   different location changes every latency).
4. Storage → Get started (creates `<project-id>.firebasestorage.app`). The
   load test uploads nothing, but the server expects a bucket to exist.
5. Enable the APIs (once):

       gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
         artifactregistry.googleapis.com firestore.googleapis.com \
         --project <staging-project-id>

6. The identity the service runs as needs Firestore. By default that is the
   project's compute service account. Give it access (once):

       PN=$(gcloud projects describe <staging-project-id> --format='value(projectNumber)')
       gcloud projects add-iam-policy-binding <staging-project-id> \
         --member "serviceAccount:${PN}-compute@developer.gserviceaccount.com" \
         --role roles/datastore.user
       gcloud projects add-iam-policy-binding <staging-project-id> \
         --member "serviceAccount:${PN}-compute@developer.gserviceaccount.com" \
         --role roles/storage.objectAdmin

7. Quota, before the bigger runs: Cloud Run → Quotas for the region. A new
   project is usually capped near 100 instances per service/region. Ask for
   what the table above needs (it can take a day or two). Until then the
   project can only reproduce production's 100.
8. Your own access for minting and seeding from this Mac:

       gcloud auth application-default login

   and make sure your account has `roles/datastore.user` (Owner has it) on
   the staging project. Do NOT download a service-account key for this, and
   never point `GOOGLE_APPLICATION_CREDENTIALS` at the production key: the
   scripts refuse a key file from another project.

Do not create any Cloud Scheduler jobs on staging. With none, no nightly or
weekly job ever runs there.

### 2. Fill in `.env.staging`

    cd backend
    cp .env.staging.example .env.staging
    openssl rand -hex 32        # paste as JWT_SECRET

Set `FIREBASE_PROJECT_ID`. Leave every outside-service key out (the list is
at the bottom of the example). The file is git-ignored and is never uploaded
(`.gcloudignore` excludes `.env.*`).

### 3. Deploy the indexes

    STAGING_PROJECT_ID=<staging-project-id> ./deploy-indexes-staging.sh

Same 130 indexes as production (the repo-root `firestore.indexes.json`), plus
the locked rules. Wait until the console shows none still building. Do this
before seeding: an index builds much faster on an empty database.

### 4. Deploy staging

    DRY_RUN=1 STAGING_PROJECT_ID=<staging-project-id> ./deploy-staging.sh   # look first
    STAGING_PROJECT_ID=<staging-project-id> ./deploy-staging.sh

It prints the service URL (the generator's `--target`) and finishes by
calling `/readiness`, which does one real Firestore read. If the revision
will not start, the service's account cannot read Firestore (step 1.6).

What the staging copy runs with, and why: see the top of `deploy-staging.sh`
and `.env.staging.example`. In short: production code paths, production
sizes, a real database or no start at all, and no email, push or admin alert
by any path.

### 5. Mint the people

    node scripts/loadtest/mint-users.js --project <staging-project-id> --users 50000

Creates the user documents and writes one signed token per person to
`~/.favcircles-loadtest/<project>/tokens.jsonl` (outside the repo, so no
deploy can upload it). Mint as many as the biggest run: **a person is never
simulated twice**, and the generator refuses a run bigger than the file.

These are ordinary accounts, deliberately not flagged as test accounts and
not on `tester…@favcircles.com` addresses: the server does less work for
those, and the numbers would come out too good. Their addresses end in
`.invalid`.

### 6. Seed their data

    node scripts/loadtest/seed.js --project <staging-project-id> --users 50000 --dry-run   # counts only
    node scripts/loadtest/seed.js --project <staging-project-id> --users 50000

Use the same `--users` (and `--seed`, if you set one) as the mint. At 50,000
people the defaults write about 4.4 million documents (dry run, 2026-12-16:
1.64 M places, 0.92 M messages, 0.82 M bell rows, 0.50 M activity rows,
0.25 M connections, 0.17 M circles, 70 k conversations, 20 k Moments, 15 k
venues; connections per person: median 8, p90 16, most 202). Expect an hour
or more; that time has not been measured. It can be stopped
and run again: it resumes from its checkpoint, and writing a document twice
changes nothing.

What it writes and how skewed it is: the header of `seed.js` and
`lib/population.js`. The sizes are guesses at real usage; if you know
production's real medians (connections per person, saves per person), pass
them (`--connections-median`, `--places-median`, …).

### 7. Run

Raise the open-file limit in every terminal that runs a generator (macOS
allows 256 by default; each connection is a file):

    ulimit -n 65536

One process comfortably simulates several thousand phones. Watch the `lag`
number at the end of each line and the "requests left … after they were due"
line at the end: if lag stays over ~100 ms the generator is the bottleneck
and the server's latency numbers are not to be trusted. Split the run over
more processes with `--shard`:

    # 5,000: one machine, 2 processes (run each in its own terminal)
    node scripts/loadtest/generator.js --project <id> --target <url> --stages 5000:10m --shard 1/2
    node scripts/loadtest/generator.js --project <id> --target <url> --stages 5000:10m --shard 2/2

    # 20,000: 4 to 6 processes.   50,000: 10 to 16 processes, on 2+ machines
    node scripts/loadtest/generator.js --project <id> --target <url> \
      --stages 5000:5m,20000:10m,50000:10m --ramp 3m --shard 1/12
    ...

Every shard takes the same `--stages`; start them within a few seconds of
each other. Shard `i/n` simulates people i, i+n, i+2n…, so shards never share
a person and together make exactly the planned number. Copy `tokens.jsonl`
to each machine (same path), or run `mint-users.js … --tokens-only` there
with the same `.env.staging`: tokens are derived from the seed and secret,
and that flag touches no database.

For the 20,000 and 50,000 runs, put the generators on Compute Engine VMs in
the staging project, in the service's region (for example 2-4 `e2-standard-8`):
a home connection and a single Mac become the bottleneck long before the
server does. One connection carries 8 phones (`--phones-per-connection`), so
50,000 phones are about 6,250 connections. `--phones-per-connection 1` gives
every phone its own socket like a real one, at about 16,000 (macOS) to
28,000 (Linux) phones per machine before ports run out.

When the shards finish:

    node scripts/loadtest/merge-results.js ~/.favcircles-loadtest/<id>/results-*.json

Reading a line:

    04:10 phones 5000/5000 streams 1998 (+212 refused 3104 dropped 0) | ok 412.0/s p50 85ms p95 610ms p99 2.1s | 429 0 5xx 37 timeout 4 conn 0 4xx 0 | lag 12ms

5,000 apps are open, 1,998 of them hold a stream, 3,104 stream attempts were
refused in the last interval. `ok …/s` and the percentiles count successful
requests only; 429, 5xx, timeouts and connection failures are counted
separately and never as throughput.

### 8. What to watch in Cloud Run while it runs

Cloud Run → `circles-backend-staging` → Metrics (set the period to 1 minute):

- **Container instance count**: does it reach max instances? How fast does it
  climb during a ramp? Stuck at max while streams are refused = the ceiling.
- **Max concurrent requests** (per instance): pinned at the concurrency
  setting means every slot is taken, mostly by streams.
- **Container CPU utilisation**: p50 and p99 across instances. Above ~70%
  at p99, raising concurrency further will raise latency.
- **Container memory utilisation**: each stream holds Firestore listeners.
  Near 100% of 512Mi instances get killed (look for "Memory limit exceeded"
  in the logs) and every stream on them drops at once.
- **Request count by response code**: 429 (Cloud Run refusing, no slot or no
  instance), 5xx (ours), and 503/504 at the edge.
- **Request latencies** and **Container startup latency**.
- Firestore → Usage: reads, writes, snapshot listeners per minute.
- Logs: `gcloud run services logs read circles-backend-staging --project <id> --region us-central1 --limit 200`

Write down, per run: phones asked, most streams held, instances at peak, CPU
and memory at peak, ok/s, p95/p99, and each failure count.

## The concurrency experiment (staging only)

Question: can one instance hold more than 20 requests, so the same phones
need fewer instances? Streams are idle most of the time, so probably yes; the
limits are memory per stream and CPU when many streams wake at once.

Redeploy staging with one change at a time and repeat the same run:

    STAGING_CONCURRENCY=20 STAGING_MAX_INSTANCES=300 STAGING_PROJECT_ID=<id> ./deploy-staging.sh
    node scripts/loadtest/generator.js … --stages 5000:10m      # baseline that fits

    STAGING_CONCURRENCY=40 STAGING_MAX_INSTANCES=300 STAGING_PROJECT_ID=<id> ./deploy-staging.sh
    … same run …
    STAGING_CONCURRENCY=80 STAGING_MAX_INSTANCES=300 STAGING_PROJECT_ID=<id> ./deploy-staging.sh
    … same run …

Compare at the same number of phones: p95/p99, 5xx, memory and CPU per
instance, instance count. A setting is good if latency and errors are no
worse than at 20 and memory stays under about 70%. If 80 runs out of memory,
try it with `STAGING_MEMORY=1Gi`. Then confirm the winner at 20,000 and
50,000 with max instances from the table.

Never run this by changing the production service. When a setting has won on
staging, changing production is a separate, deliberate decision (one line in
`deploy.sh`).

## Five ways the numbers can mislead

1. **Fast failures counted as throughput.** A server that is falling over
   answers 429 and 503 in a millisecond. Count them with the successes and
   the worse it gets, the better requests-per-second and latency look. Here
   `ok/s` and the percentiles are successes only and every failure kind has
   its own column. Read the failure columns first.
2. **No stream per simulated user.** Requests alone never fill the request
   slots; streams do. A tool that only sends requests will say the server
   handles 50,000 users when it can hold 2,000 open apps. Check "most streams
   open at once" against the phones asked for.
3. **Thin seed data.** An account with nothing in it answers every request
   from one small read. If you skip `seed.js`, or seed tiny sizes, every
   latency here is fiction. Sanity check: `GET /api/connections` and
   `POST /api/places/batch` should be among the slowest rows, not the fastest.
4. **Too few distinct users.** The server caches each person's identity for
   20 s, shares stream listeners per person, and counts rate limits per
   person. 50,000 phones on 500 accounts is a fraction of the load of 50,000
   people. The generator refuses to reuse a person; do not work around it.
5. **Staging unlike production.** Same code, but check: same region and
   Firestore location, same cpu/memory/concurrency (unless that is the
   experiment), all indexes built, the same feature switches, and a database
   of similar size. Known differences are listed below.

Also: if `lag` is high the generator was the bottleneck, and a run from a
home connection measures the home connection.

## Known gaps between this test and real traffic

- Outside services are off: no Google Places, no push delivery, no email.
  Requests that would call them in production are faster here.
- Seeded venues have no Google id and no photos; Moments point at
  `.invalid` files (nothing downloads media in this test). Seeded circles
  use the stock cover image links, which are public files in the production
  bucket; they are only text here, nothing fetches them.
- Phones share connections (8 per connection, HTTP/2). The front end's TLS
  work for 50,000 separate phones is Google's, not ours, and is not measured.
- Staging has a start-up probe on `/readiness`; production has none.
  `STAGING_STARTUP_PROBE=0` removes it.
- The launch burst is the 13 requests named in the measurement plus screens
  to make up the measured size (median 17, p90 43). The app's real mix has
  more endpoints; the exact list is in `lib/cadence.js` and is easy to extend.
- `GET /api/connections/:id` is left out of the screen mix: it currently
  answers 500 to every caller (the route names the parameter `:id`, the
  handler reads `connectionId`). Add it to `SCREENS` once that is fixed.
- Screens and likes open the person's own circles and places (the ids the
  launch learned). Opening someone else's circle costs more (access checks)
  and liking someone else's place fans out (a bell row, an activity row);
  both are under-counted here. Profiles (`/api/users/:id`,
  `/api/videos/user/:id`) are other people's.
- `--session 5m` (how long an app stays open before it is closed and
  launched again) is a guess, and it sets the launch rate, which is most of
  the request load. If production logs give a real figure, pass it.
- `GET /api/connections` loads every circle into each instance's memory
  (`services/userStatsCache.js`). With 165,000 seeded circles a 512Mi
  instance may run out of memory, not just cost reads. If instances die
  with "Memory limit exceeded" at the first connections request, that is
  this, and it is what production would do at that size.
- The generator has only been run against the stub. The first run against
  staging is also the first check that it reads the real answers correctly:
  look at the "launches that found something to open" line; it should be
  near 100% for circles, people and places.
- A brand-new Firestore database is slower for its first minutes under
  heavy load (it splits as it warms). Run the 5,000 stage first, every time.

## What it costs (the drivers, largest first)

- **Cloud Run instance time.** An instance holding streams is always "in a
  request", so it is billed all the time it is up: roughly $0.09 an hour
  each at 1 vCPU / 512Mi. 2,500 instances (50,000 phones at 20 each) is
  about $230 an hour; at 80 each, about $60 an hour. Min instances (2) cost
  about $4 a day while staging exists; set `STAGING_MIN_INSTANCES=0` between
  test days.
- **Firestore reads.** Every app launch is a burst of reads, every stream
  opens several listeners, and `GET /api/connections` reads the whole
  `circles` collection once per instance every 15 minutes
  (`services/userStatsCache.js`): with 50,000 seeded people that is about
  170,000 reads per instance per 15 minutes, which at 2,500 instances is
  hundreds of millions of reads, on the order of $100-250 per 15 minutes.
  Watch Firestore usage during the first 5,000 run before going bigger; this
  one is a real finding about production, not a staging artefact.
- **Seeding.** About 4.4 million writes once: under $10.
- **Generator VMs**, if used: under a dollar an hour each.
- Network, Cloud Build and logs: small. (Logs are not nothing: the server
  logs every request. Consider a log exclusion on staging for long runs.)

Set a budget alert on the staging project before the first big run.

## Teardown

Between test days (keeps the data, stops the spend):

    STAGING_MIN_INSTANCES=0 STAGING_PROJECT_ID=<id> ./deploy-staging.sh

Remove the service:

    gcloud run services delete circles-backend-staging --project <id> --region us-central1

Remove everything (data, service, bucket), when the testing is over:

    gcloud projects delete <staging-project-id>

and on each machine that ran the tools: `rm -rf ~/.favcircles-loadtest`.
Every seeded document carries `loadTest: true` if you ever need to tell
seeded data from anything added by hand.

## Trying the generator without any cloud

    node scripts/loadtest/stub-server.js --port 8089 --max-streams 150 --stream-seconds 8 --fail-rate 0.02 &
    printf 'FIREBASE_PROJECT_ID=fc-local-stub\nJWT_SECRET=%s\n' "$(openssl rand -hex 32)" > /tmp/stub.env
    node scripts/loadtest/mint-users.js --project fc-local-stub --users 300 --env-file /tmp/stub.env --data-dir /tmp/stub-data --tokens-only
    node scripts/loadtest/generator.js --project fc-local-stub --target http://127.0.0.1:8089 \
      --data-dir /tmp/stub-data --stages 200:20s:10s,300:15s:5s --report 5s --session 0

The stub is canned answers. It shows that the generator ramps, holds and
reconnects streams, falls back when they are refused, and counts failures
apart from successes. It says nothing about the backend.

## Files

- `../../deploy-staging.sh`, `../../deploy-indexes-staging.sh`, `../../.env.staging.example`
- `mint-users.js`, `seed.js`, `generator.js`, `merge-results.js`, `stub-server.js`
- `lib/guard.js` (the refusals), `lib/population.js` (who the people are),
  `lib/stages.js` (the run's shape), `lib/cadence.js` (the app's timing
  rules, mirrored from `ios/Circles-iOS-UIKit/Logic/RealtimePolicy.swift`:
  keep them in step), `lib/phone.js` (one simulated phone),
  `lib/transport.js` (connections), `lib/stats.js` (counting)
- Tests: `__tests__/` here (`npx jest scripts/loadtest`), and the server's
  switches in `services/__tests__/stagingSwitches.test.js`,
  `services/__tests__/readiness.test.js`, `config/__tests__/stagingDatabase.test.js`
