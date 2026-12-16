#!/usr/bin/env node
// backend/scripts/loadtest/merge-results.js
//
// Adds the result files of several generator shards into one table.
//   node scripts/loadtest/merge-results.js ~/.favcircles-loadtest/<project>/results-*.json
// The histograms are added bucket by bucket, so the percentiles are those of
// all requests together (averaging each shard's percentiles would be wrong).
// Reads local files only.
const fs = require('fs');
const { Stats, summaryTable } = require('./lib/stats');

const files = process.argv.slice(2);
if (files.length === 0) { console.error('Usage: merge-results.js results-*.json'); process.exit(1); }
const runs = files.map((file) => JSON.parse(fs.readFileSync(file, 'utf8')));
const targets = new Set(runs.map((r) => `${r.target} ${r.stages}`));
if (targets.size > 1) console.warn(`⚠️ These files are from different runs:\n  ${[...targets].join('\n  ')}\n`);
const total = new Stats();
runs.forEach((run) => total.merge(Stats.fromJSON(run.stats)));
const seconds = Math.max(...runs.map((r) => r.seconds));
console.log(`${runs.length} shard(s): ${runs.map((r) => r.shard).join(', ')}. Target ${runs[0].target}, stages ${runs[0].stages}.`);
console.log(`Most streams open at once (sum of each shard's peak): ${runs.reduce((n, r) => n + (r.peakStreams || 0), 0)}. App launches: ${runs.reduce((n, r) => n + (r.launches || 0), 0)}.\n`);
console.log(summaryTable(total, seconds));
