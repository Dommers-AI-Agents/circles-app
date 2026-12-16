#!/usr/bin/env node
// backend/scripts/loadtest/stub-server.js
//
// A stand-in server on this machine, for trying the generator itself (its
// arithmetic, its reports, its reconnects) without any cloud. It answers the
// same paths with canned data and can be told to refuse streams or fail
// requests. It is NOT the backend and measures nothing about it: never start
// the real server on a laptop for this (it would load the production .env).
//
//   node scripts/loadtest/stub-server.js --port 8089 --project fc-local-stub \
//     [--max-streams 50] [--stream-seconds 20] [--fail-rate 0.02] [--limit-rate 0.01]
const http2 = require('http2');
const { parseArgs, assertStagingProject } = require('./lib/guard');

function startStub({ port = 8089, project = 'fc-local-stub', maxStreams = Infinity, streamSeconds = 20, failRate = 0, limitRate = 0 } = {}) {
  assertStagingProject(project);
  const state = { streams: 0, requests: 0 };
  const server = http2.createServer();
  const json = (stream, status, body, extra = {}) => {
    if (stream.destroyed) return;
    stream.respond({ ':status': status, 'content-type': 'application/json', ...extra });
    stream.end(JSON.stringify(body));
  };
  server.on('stream', (stream, headers) => {
    stream.on('error', () => {});
    const url = headers[':path'].split('?')[0];
    state.requests += 1;
    if (url === '/readiness') return json(stream, 200, { ready: true, database: 'firestore', loadTestTarget: true, projectId: project, service: 'stub', revision: 'stub' });
    if (url === '/api/sse/stream') {
      if (state.streams >= maxStreams) return json(stream, 429, { success: false }, { 'retry-after': '5' });
      state.streams += 1;
      let open = true;
      const done = () => { if (open) { open = false; state.streams -= 1; clearTimeout(timer); } };
      stream.respond({ ':status': 200, 'content-type': 'text/event-stream' });
      stream.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);
      const timer = setTimeout(() => {
        if (stream.destroyed) return;
        stream.write(`data: ${JSON.stringify({ type: 'stream_end', reason: 'lifetime' })}\n\n`);
        stream.end();
      }, streamSeconds * 1000 * (0.8 + Math.random() * 0.4));
      stream.on('close', done);
      return undefined;
    }
    const roll = Math.random();
    if (roll < failRate) return json(stream, 503, { success: false });
    if (roll < failRate + limitRate) return json(stream, 429, { success: false });
    const ids = (prefix, n) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}` }));
    const answers = {
      '/api/config/client': { success: true, data: { realtime: { stream: true, messagePollSeconds: 60, messagePollSecondsNoStream: 20 } } },
      '/api/users/me': { success: true, user: { id: 'stub' } },
      '/api/circles': { success: true, circles: ids('c', 3) },
      '/api/connections': { success: true, connections: ids('p', 5).map((p) => ({ status: 'accepted', connectedUser: p })) },
      '/api/messages/conversations': { success: true, conversations: ids('v', 2) },
      '/api/places/batch': { success: true, places: ids('s', 20) }
    };
    setTimeout(() => json(stream, 200, answers[url] || { success: true }), 5 + Math.random() * 30);
    return undefined;
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, state, port: server.address().port })));
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  startStub({
    port: Number(args.port || 8089), project: args.project || 'fc-local-stub',
    maxStreams: args['max-streams'] ? Number(args['max-streams']) : Infinity,
    streamSeconds: Number(args['stream-seconds'] || 20), failRate: Number(args['fail-rate'] || 0), limitRate: Number(args['limit-rate'] || 0)
  }).then(({ port, state }) => {
    console.log(`Stub server on http://127.0.0.1:${port} (not the backend; for trying the generator only)`);
    setInterval(() => console.log(`  stub: ${state.streams} streams open, ${state.requests} requests so far`), 10000);
  });
}

module.exports = { startStub };
