// backend/scripts/loadtest/lib/transport.js
//
// The generator's connections to the server: HTTP/2, a few simulated phones
// per connection.
//
// Why not one socket per phone, as real phones have: one machine has about
// 16,000 (macOS) to 28,000 (Linux) outgoing ports per target address, so
// 50,000 streams would need several machines just for ports. Cloud Run's
// front end speaks HTTP/2 to clients and turns every HTTP/2 stream into its
// own request to an instance, so each simulated phone's live stream still
// takes one request slot, which is the thing being measured. What this does
// not reproduce is 50,000 TLS handshakes; those land on Google's front end,
// not on our instances. --phones-per-connection 1 gives each phone its own
// socket when exactness matters more than reach.
const http2 = require('http2');

const BODY_CAP = 4 * 1024 * 1024;

class Transport {
  /**
   * @param {URL} target
   * @param {{ phonesPerConnection?: number, requestTimeoutMs?: number, now?: () => number }} options
   */
  constructor(target, { phonesPerConnection = 8, requestTimeoutMs = 30000 } = {}) {
    this.origin = target.origin;
    this.phonesPerConnection = Math.max(1, phonesPerConnection);
    this.requestTimeoutMs = requestTimeoutMs;
    this.slots = new Map(); // slot number -> session
    this.connects = 0;
    this.connectErrors = 0;
    this.closed = false;
  }

  /** The connection phone number `phone` shares. A dead one is replaced on next use. */
  session(phone) {
    const slot = Math.floor(phone / this.phonesPerConnection);
    let session = this.slots.get(slot);
    if (session && !session.closed && !session.destroyed && !session.leaving) return session;
    session = http2.connect(this.origin);
    this.connects += 1;
    session.setMaxListeners(0);
    // The front end says "no new requests on this connection" now and then:
    // requests in flight finish, new ones go on a fresh connection
    session.on('goaway', () => { session.leaving = true; });
    session.on('error', () => { this.connectErrors += 1; });
    session.on('close', () => { if (this.slots.get(slot) === session) this.slots.delete(slot); });
    this.slots.set(slot, session);
    return session;
  }

  headers(method, path, token, extra = {}) {
    return {
      ':method': method, ':path': path,
      'user-agent': 'FavCircles-loadtest/1.0',
      accept: 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...extra
    };
  }

  /**
   * One request, read to the end.
   * @returns {Promise<{ status: number, error: null|'timeout'|'connection', body?: object, retryAfter?: number }>}
   */
  request(phone, { method = 'GET', path, token = null, body = null, wantBody = false }) {
    return new Promise((resolve) => {
      let done = false; let status = 0; let retryAfter = null; let size = 0; const chunks = [];
      let req;
      const finish = (error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        const result = { status, error, retryAfter };
        if (wantBody && !error && status >= 200 && status < 300) {
          try { result.body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (_) { result.body = null; }
        }
        resolve(result);
      };
      const timer = setTimeout(() => { if (req) req.close(http2.constants.NGHTTP2_CANCEL); finish('timeout'); }, this.requestTimeoutMs);
      try {
        const payload = body ? Buffer.from(JSON.stringify(body)) : null;
        req = this.session(phone).request(
          this.headers(method, path, token, payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}),
          { endStream: !payload }
        );
        req.on('response', (headers) => {
          status = Number(headers[':status']) || 0;
          if (headers['retry-after']) retryAfter = Number(headers['retry-after']) || null;
        });
        req.on('data', (chunk) => { if (wantBody && size < BODY_CAP) { chunks.push(chunk); size += chunk.length; } });
        req.on('end', () => finish(status ? null : 'connection'));
        req.on('error', () => finish('connection'));
        req.on('close', () => finish(status ? null : 'connection'));
        if (payload) req.end(payload);
      } catch (_) {
        finish('connection');
      }
    });
  }

  /**
   * The live-updates stream, as the app opens it. Calls back once with how it
   * began, and once with how it ended.
   * @param {{ onOpen: Function, onRefused: Function, onEnd: Function }} handlers
   *   onOpen()                          the server answered 200
   *   onRefused({ status, retryAfter }) the server answered anything else
   *   onEnd({ opened, byServer })       opened: it had answered 200;
   *                                     byServer: it said `stream_end` first (its lifetime was up)
   * @returns {{ close: Function }}
   */
  openStream(phone, token, { onOpen, onRefused, onEnd }) {
    let opened = false; let refused = false; let ended = false; let sawEnd = false; let tail = '';
    let req = null;
    const end = () => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      if (!refused) onEnd({ opened, byServer: sawEnd });
    };
    // No answer at all within the request timeout: the connection is not working
    const timer = setTimeout(() => { if (!opened && !refused && req) req.close(http2.constants.NGHTTP2_CANCEL); }, this.requestTimeoutMs);
    try {
      req = this.session(phone).request(this.headers('GET', '/api/sse/stream', token, { accept: 'text/event-stream', 'x-fc-stream': '2' }));
      req.on('response', (headers) => {
        const status = Number(headers[':status']) || 0;
        clearTimeout(timer);
        if (status === 200) { opened = true; onOpen(); return; }
        refused = true;
        onRefused({ status, retryAfter: Number(headers['retry-after']) || null });
        req.close(http2.constants.NGHTTP2_CANCEL);
      });
      req.on('data', (chunk) => {
        // Only one thing in the stream changes what the phone does next
        const text = tail + chunk.toString('utf8');
        if (text.includes('"stream_end"')) sawEnd = true;
        tail = text.slice(-16);
      });
      req.on('end', end);
      req.on('error', end);
      req.on('close', end);
      req.end();
    } catch (_) {
      setImmediate(end);
    }
    return { close: () => { ended = true; clearTimeout(timer); if (req && !req.closed) req.close(http2.constants.NGHTTP2_CANCEL); } };
  }

  connectionCount() { return this.slots.size; }

  close() {
    this.closed = true;
    this.slots.forEach((session) => { try { session.destroy(); } catch (_) { /* already gone */ } });
    this.slots.clear();
  }
}

module.exports = { Transport };
