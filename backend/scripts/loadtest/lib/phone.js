// backend/scripts/loadtest/lib/phone.js
//
// One simulated phone with the app open: the launch burst, one live-updates
// stream, the polls that back it up, a screen now and then, a rare write.
// All timing rules come from lib/cadence.js (the app's own rules); this file
// only runs them. The transport, the clock and the randomness are passed in,
// so the behaviour can be tested without a network.
const cadence = require('./cadence');

class Phone {
  /**
   * @param {object} deps
   *   id         this phone's number (which connection it shares)
   *   token, lat, lng   who it is and where its map opens
   *   transport  { request(), openStream() } (lib/transport.js)
   *   stats      lib/stats.js Stats
   *   options    { screensPerHour, writesPerHour }
   *   onStreamChange(delta)  +1 / -1 as its stream opens and closes
   */
  constructor({ id, token, lat, lng, transport, stats, options = {}, random = Math.random, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, onStreamChange = () => {} }) {
    Object.assign(this, { id, token, lat, lng, transport, stats, options, random, now, setTimer, clearTimer, onStreamChange });
    this.ids = { circles: [], people: [], conversations: [], places: [] };
    this.config = null;        // the `realtime` part of the client config
    this.timers = new Set();
    this.open = false;
    this.stream = null;
    this.streamStarted = false;
    this.streamHealthy = false;
    this.streamOpenedAt = null;
    this.attempt = 0;
    this.waitingForToken = false;
  }

  after(seconds, fn) {
    if (!this.open || !Number.isFinite(seconds)) return;
    const due = this.now() + seconds * 1000;
    const timer = this.setTimer(() => { this.timers.delete(timer); if (this.open) fn(due); }, seconds * 1000);
    this.timers.add(timer);
  }

  /** One request, counted. `due`: when it was meant to leave (latency is measured from then). */
  async send(name, { method = 'GET', path, body = null, auth = true, keep = null }, due = this.now()) {
    this.stats.late.record(Math.max(0, this.now() - due));
    const result = await this.transport.request(this.id, { method, path, body, token: auth ? this.token : null, wantBody: Boolean(keep) });
    this.stats.record(name, { status: result.status, error: result.error, ms: this.now() - due });
    return result;
  }

  // --- launch ------------------------------------------------------------------
  launch() {
    this.open = true;
    cadence.LAUNCH_CORE.forEach((step) => this.after(step.at, (due) => this.launchStep(step, due, 0)));
    // The rest of a busy launch: screens opened straight away
    const extras = cadence.launchSize(this.random(), this.random()) - cadence.LAUNCH_CORE.length;
    for (let i = 0; i < extras; i++) this.after(3 + this.random() * 7, (due) => this.openScreen(due));
    // The stream starts once the server's settings are in (or after a second without them)
    this.after(1, () => { if (!this.stream && !this.streamStarted) this.startStream(); });
    // By now the stream has usually answered, so the first wait is the right one
    this.after(2, () => this.schedulePolls());
    this.after(10 + cadence.nextEventIn(this.options.screensPerHour, this.random()), (due) => this.screenTick(due));
    this.after(10 + cadence.nextEventIn(this.options.writesPerHour, this.random()), (due) => this.writeTick(due));
  }

  async launchStep(step, due, tries) {
    let path = step.path;
    let body = null;
    if (step.viewport) path = cadence.viewportPath(this, this.random());
    if (step.batch) {
      // The places of this person's circles: it needs the circle list first
      if (this.ids.circles.length === 0) {
        if (tries < 5) this.after(1, (again) => this.launchStep(step, again, tries + 1));
        return;
      }
      path = '/api/places/batch?lean=1';
      body = { circleIds: this.ids.circles.slice(0, 50), lean: true };
    }
    const result = await this.send(step.name, { method: step.method, path, body, auth: step.auth !== false, keep: step.keep || (step.batch ? 'places' : null) }, due);
    if (!result.body) { if (step.keep === 'config' && !this.streamStarted) this.startStream(); return; }
    if (step.keep === 'config') {
      const data = result.body.data || result.body;
      this.config = (data && data.realtime) || null;
      if (!this.streamStarted) this.startStream();
      return;
    }
    const learned = cadence.learnIds(step.batch ? 'places' : step.keep, result.body);
    Object.assign(this.ids, learned);
    // Counted, so a run where nobody has anything to open cannot pass unnoticed
    Object.entries(learned).forEach(([kind, list]) => this.stats.learn(kind, list.length > 0));
  }

  // --- the stream ----------------------------------------------------------------
  startStream() {
    this.streamStarted = true;
    if (!this.open || this.stream || this.waitingForToken) return;
    if (!cadence.streamEnabled(this.config)) return; // the server's switch is off: polling only
    // `over`: it was refused or ended before openStream even returned
    let over = false;
    const handle = this.transport.openStream(this.id, this.token, {
      onOpen: () => {
        this.stats.stream('opened');
        this.streamHealthy = true;
        this.streamOpenedAt = this.now();
        this.onStreamChange(1);
      },
      onRefused: ({ status, retryAfter }) => {
        over = true;
        this.stream = null;
        const retry = cadence.streamRetry({ status, retryAfter, attempt: (this.attempt += 1), random: this.random() });
        if (retry.waitForNewToken) {
          // Asking again with the same sign-in gets the same answer
          this.stats.stream('refusedAuth', status);
          this.waitingForToken = true;
          return;
        }
        this.stats.stream('refused', status);
        this.after(retry.wait, () => this.startStream());
      },
      onEnd: ({ opened, byServer }) => {
        over = true;
        if (!this.open) return;
        this.stream = null;
        const healthyFor = opened && this.streamOpenedAt ? (this.now() - this.streamOpenedAt) / 1000 : null;
        if (opened) { this.streamHealthy = false; this.streamOpenedAt = null; this.onStreamChange(-1); }
        if (opened && byServer) {
          // Its lifetime was up: nothing is wrong, come straight back
          this.stats.stream('endedByServer');
          this.attempt = 0;
          this.after(cadence.resumeDelay(this.random()), () => this.startStream());
          return;
        }
        this.stats.stream(opened ? 'dropped' : 'openFailed');
        this.attempt = cadence.nextReconnectAttempt(this.attempt, healthyFor);
        this.after(cadence.reconnectDelay(this.attempt, this.random()), () => this.startStream());
      }
    });
    if (!over) this.stream = handle;
  }

  // --- the polls behind the stream ------------------------------------------------
  // Each wait is worked out when the last check finishes, from the stream's
  // health at that moment: a phone whose stream was refused checks 3x as often.
  schedulePolls() {
    const messages = () => this.after(cadence.messagePollInterval({ streamHealthy: this.streamHealthy, config: this.config }), async (due) => {
      await this.send('GET /api/messages/unread-count', { path: '/api/messages/unread-count' }, due);
      messages();
    });
    const bell = () => this.after(cadence.bellPollInterval(this.streamHealthy), async (due) => {
      await this.send('GET /api/notifications/unread-count', { path: '/api/notifications/unread-count' }, due);
      bell();
    });
    messages();
    bell();
  }

  // --- screens and writes -----------------------------------------------------------
  async openScreen(due) {
    const pick = (list) => list[Math.floor(this.random() * list.length)];
    const screen = cadence.pickAction(cadence.SCREENS, this.ids, this.random());
    if (!screen) return;
    const path = screen.viewport ? cadence.viewportPath(this, this.random()) : screen.path(this.ids, pick);
    await this.send(screen.name, { path }, due);
  }

  screenTick(due) {
    this.openScreen(due);
    this.after(cadence.nextEventIn(this.options.screensPerHour, this.random()), (next) => this.screenTick(next));
  }

  writeTick(due) {
    const pick = (list) => list[Math.floor(this.random() * list.length)];
    const write = cadence.pickAction(cadence.WRITES, this.ids, this.random());
    if (write) this.send(write.name, { method: write.method, path: write.path(this.ids, pick), body: write.body() }, due);
    this.after(cadence.nextEventIn(this.options.writesPerHour, this.random()), (next) => this.writeTick(next));
  }

  /** The app left the screen: the stream is closed and the polls stop, as the app does. */
  close() {
    if (!this.open) return;
    this.open = false;
    this.timers.forEach((timer) => this.clearTimer(timer));
    this.timers.clear();
    if (this.stream) {
      this.stream.close();
      this.stream = null;
      if (this.streamHealthy) { this.streamHealthy = false; this.onStreamChange(-1); }
      this.stats.stream('closedByUs');
    }
  }
}

module.exports = { Phone };
