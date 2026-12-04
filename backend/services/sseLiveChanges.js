/**
 * A Firestore listener's FIRST snapshot reports every document already in
 * the query as `added`. For the live stream that is history, not news: each
 * SSE (re)connect used to announce the newest 5 activities per chunk of 30
 * connections, plus the pending requests, unread message, suggestion and
 * notification, as if they had just happened. The phone then refetched once
 * per fake event (about 20 Activity reloads every time the app came to the
 * foreground; Wes, 2026-12-04, slow push taps).
 *
 * `const isHistory = historyGate()` then, first thing in the snapshot
 * handler, `if (isHistory()) return;`. It is true exactly once.
 */
function historyGate() {
  let primed = false;
  return () => {
    if (primed) return false;
    primed = true;
    return true;
  };
}

module.exports = { historyGate };
