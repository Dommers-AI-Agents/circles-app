// backend/scripts/loadtest/lib/stages.js
//
// The shape of a run: how many simulated phones should be open at each
// moment. Pure.
//
// --stages 5000:5m,20000:10m,50000:10m means: climb to 5,000 and hold for 5
// minutes, climb to 20,000 and hold 10, climb to 50,000 and hold 10. Each
// climb is a straight line taking --ramp (default 2m), or a third field per
// stage (20000:10m:4m). A final stage of 0 (0:1m) winds down.
//
// A climb is never instant: phones that all launch in the same second hit
// the server with all their launch bursts at once, which measures a stampede
// that the reconnect spread in the app exists to prevent.

const UNITS = { s: 1000, m: 60000, h: 3600000 };

/** "90s", "5m", "1h", or plain seconds, in milliseconds. */
function parseDuration(text) {
  const m = String(text).trim().match(/^(\d+(?:\.\d+)?)(s|m|h)?$/);
  if (!m) throw new Error(`"${text}" is not a duration (use 90s, 5m or 1h)`);
  return Math.round(Number(m[1]) * UNITS[m[2] || 's']);
}

/**
 * @returns {Array<{ target: number, rampMs: number, holdMs: number, startMs: number, from: number }>}
 */
function parseStages(text, defaultRamp = '2m') {
  const parts = String(text || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) throw new Error('--stages is empty (example: 5000:5m,20000:10m)');
  let clock = 0; let from = 0;
  return parts.map((part) => {
    const fields = part.split(':');
    if (fields.length < 2 || fields.length > 3) throw new Error(`Stage "${part}" must be users:hold or users:hold:ramp`);
    const target = Number(fields[0]);
    if (!Number.isInteger(target) || target < 0) throw new Error(`Stage "${part}": users must be a whole number`);
    const stage = { target, holdMs: parseDuration(fields[1]), rampMs: parseDuration(fields[2] || defaultRamp), startMs: clock, from };
    clock += stage.rampMs + stage.holdMs;
    from = target;
    return stage;
  });
}

const totalMs = (stages) => stages.reduce((n, s) => n + s.rampMs + s.holdMs, 0);
const peakUsers = (stages) => stages.reduce((n, s) => Math.max(n, s.target), 0);

/** How many phones should be open `elapsedMs` into the run. */
function targetAt(stages, elapsedMs) {
  if (elapsedMs < 0) return 0;
  for (const stage of stages) {
    const sinceStart = elapsedMs - stage.startMs;
    if (sinceStart < stage.rampMs) {
      return Math.round(stage.from + (stage.target - stage.from) * (stage.rampMs === 0 ? 1 : sinceStart / stage.rampMs));
    }
    if (sinceStart < stage.rampMs + stage.holdMs) return stage.target;
  }
  return 0; // the run is over
}

/** Which stage is in progress (for labelling the output), or -1 after the end. */
function stageIndexAt(stages, elapsedMs) {
  return stages.findIndex((s) => elapsedMs >= s.startMs && elapsedMs < s.startMs + s.rampMs + s.holdMs);
}

/** "2/4" → { index: 1, of: 4 }. One process is 1/1. */
function parseShard(text) {
  if (text === undefined || text === true || text === '') return { index: 0, of: 1 };
  const m = String(text).match(/^(\d+)\/(\d+)$/);
  if (!m || Number(m[2]) < 1 || Number(m[1]) < 1 || Number(m[1]) > Number(m[2])) throw new Error(`--shard "${text}" must be i/n with 1 <= i <= n`);
  return { index: Number(m[1]) - 1, of: Number(m[2]) };
}

/**
 * Phone number k belongs to shard (k mod n). Of the first `target` phones,
 * how many are this shard's: the shards' answers always add up to `target`,
 * and no person is ever simulated by two machines.
 */
function shardShare(target, shard) {
  if (target <= shard.index) return 0;
  return Math.floor((target - 1 - shard.index) / shard.of) + 1;
}

/** The global phone number of this shard's j-th phone (which line of the tokens file it uses). */
const shardMember = (j, shard) => shard.index + j * shard.of;

module.exports = { parseDuration, parseStages, totalMs, peakUsers, targetAt, stageIndexAt, parseShard, shardShare, shardMember };
