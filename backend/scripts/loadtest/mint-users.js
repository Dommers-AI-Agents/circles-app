#!/usr/bin/env node
// backend/scripts/loadtest/mint-users.js
//
// Creates N simulated people in the STAGING Firestore and writes a signed
// session token for each to a local file, for generator.js.
//
//   node scripts/loadtest/mint-users.js --project <staging-project-id> --users 50000
//
// A person here is what the server's sign-in makes: a users/{uid} document
// built by the server's own model (so name search tokens are there and the
// first request does not have to write them) and an HS256 token
// { uid, email } signed with staging's JWT_SECRET.
//
// They are ordinary accounts on purpose: NOT flagged isTestAccount and not on
// a tester@/cliptest@ address, because the server does less work for those
// (services/hiddenAccounts) and the numbers would come out too good. Their
// addresses end in .invalid, which no mail server can deliver to.
//
// Safe to run again: an existing person is left exactly as they are.
// Refuses the production project, and any disagreement about the project
// between --project, .env.staging and the credentials (lib/guard.js).
const fs = require('fs');
const path = require('path');
const guard = require('./lib/guard');
const { createPopulation, daysAgo } = require('./lib/population');

async function main(argv = process.argv.slice(2)) {
  const args = guard.parseArgs(argv);
  if (args.help) {
    console.log('Usage: mint-users.js --project <staging-id> --users <n> [--seed favcircles] [--env-file path] [--credentials key.json] [--data-dir dir] [--token-days 30] [--tokens-only]');
    return;
  }
  const project = guard.assertStagingProject(args.project);
  const env = guard.loadStagingEnv(project, args['env-file'] ? path.resolve(args['env-file']) : undefined);
  const count = Number(args.users);
  if (!Number.isInteger(count) || count < 1 || count > 2000000) throw new guard.GuardError('--users must be a whole number from 1 to 2,000,000.');
  const tokenDays = Number(args['token-days'] || 30);
  const population = createPopulation({ seed: String(args.seed || 'favcircles'), users: count });
  const dir = guard.dataDir(project, args['data-dir']);
  const tokensFile = path.join(dir, 'tokens.jsonl');

  console.log(`Project: ${project} (staging). People: ${count}. Tokens: ${tokensFile}`);

  // Tokens first: pure signing, no network. One line per person, in order,
  // so line k is simulated phone k on every machine.
  const jwt = require('jsonwebtoken');
  const out = fs.createWriteStream(tokensFile, { mode: 0o600 });
  for (let i = 0; i < count; i++) {
    const person = population.user(i);
    const token = jwt.sign({ uid: person.uid, email: person.email }, env.JWT_SECRET, { algorithm: 'HS256', expiresIn: `${tokenDays}d` });
    out.write(`${JSON.stringify({ i, uid: person.uid, token, lat: Number(person.lat.toFixed(5)), lng: Number(person.lng.toFixed(5)) })}\n`);
  }
  await new Promise((resolve, reject) => { out.end(resolve); out.on('error', reject); });
  console.log(`Wrote ${count} tokens (valid ${tokenDays} days).`);
  if (args['tokens-only']) return;

  const { db } = guard.initStagingFirestore(project, { credentials: args.credentials });
  // Only now: the model file binds to whatever Firebase app exists
  const { COLLECTIONS, createUser } = require('../../models/FirestoreModels');

  const writer = db.bulkWriter();
  // An existing person is not an error and is never overwritten (seed.js has
  // since given them friends). Anything else is retried by the writer.
  writer.onWriteError((error) => error.code !== 6 && error.failedAttempts < 5);
  let created = 0; let existing = 0; let failed = 0;
  const now = Date.now();
  for (let i = 0; i < count; i++) {
    const person = population.user(i);
    const joined = daysAgo(person.daysOld, now);
    const doc = {
      ...createUser({
        uid: person.uid, email: person.email,
        displayName: person.displayName, firstName: person.firstName, lastName: person.lastName,
        location: `${person.city.name}, ${person.city.state}`, zipcode: person.city.zip,
        onboardingCompleted: true, hasCompletedTutorial: true
      }),
      createdAt: joined, updatedAt: joined,
      // For finding and removing these later; no server code reads it
      loadTest: true
    };
    writer.create(db.collection(COLLECTIONS.USERS).doc(person.uid), doc)
      .then(() => { created += 1; })
      .catch((error) => { if (error.code === 6) existing += 1; else { failed += 1; if (failed <= 5) console.error(`  ${person.uid}: ${error.message}`); } });
    if ((i + 1) % 5000 === 0) { await writer.flush(); console.log(`  ${i + 1} / ${count}`); }
  }
  await writer.close();
  console.log(`People: ${created} created, ${existing} already there, ${failed} failed.`);
  if (failed > 0) process.exitCode = 1;
  else console.log('Next: node scripts/loadtest/seed.js --project ' + project + ' --users ' + count);
}

if (require.main === module) guard.run(main);
module.exports = { main };
