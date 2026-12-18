// services/securityWatch/rules.js
//
// The security watchdog's rules, pure (Wes, 2026-12-18: "put a watchdog in
// place to check for any suspicious activity and keep me aware of holes
// someone may be accessing"). What each event means, which ones page the
// admin at once, what counts as a burst, and how the daily report reads.
// Recording and sending live in ./index.js; the nightly account check in
// ./accountScan.js.

// urgent: an alert the moment it happens (at most one an hour per kind).
// burst: that many from one source (address, account or email) in an hour
//        makes an alert on the hourly check, even for a non-urgent kind.
const KINDS = {
  stale_token_email: { urgent: true,
    label: "A deleted account's token was tried against the account that holds its email now",
    meaning: 'This is the takeover the audit closed: sign up with someone\'s email, delete the account, wait for them to join. It was refused.' },
  refresh_not_session: { urgent: true,
    label: 'A link token or assistant token was offered as a session to renew',
    meaning: 'Someone tried to trade a token from a link (or an AI connection) for a full sign-in. It was refused.' },
  unlinked_password_login: { urgent: true,
    label: 'A correct password that does not belong to the account was refused',
    meaning: 'Someone made a password for an address through Firebase\'s public sign-up and tried to sign in as the account that holds it. Rarely: an old account whose password record needs linking.' },
  proof_on_unproven_account: { urgent: true,
    label: 'The owner of an email just proved it, on an account someone made with a password or passkey',
    meaning: 'OPEN HOLE. Whoever made the account can still sign in with that password or passkey. Usually it is the same person on a new phone; if the account was made long before, or from somewhere else, remove the old credential.' },
  store_claim_unproven_email: { urgent: true,
    label: 'A store was handed to an account because it typed the store\'s owner email (never proved)',
    meaning: 'OPEN HOLE. Check that this person is the owner; if not, remove them in Manage Store.' },
  store_team_unproven_email: {
    label: 'A store\'s owner or manager was set by email, and that account never proved the email',
    meaning: 'Someone was put on a store\'s team on purpose, by typing an address. Whoever made the account with that address may not be the person who was meant. Check with the store, and remove them in Manage Store if not.' },
  admin_route_denied: { burst: 5,
    label: 'A signed-in account asked for an admin-only page',
    meaning: 'The app never does this for an ordinary account, so it is someone exploring.' },
  hidden_item_probe: { burst: 15,
    label: 'An account asked for places, moments or activity it may not see',
    meaning: 'A few are normal (an old link, something made private). Many from one account means ids are being guessed.' },
  shared_key_denied: { burst: 5,
    label: 'A wrong key on a machine-only door (scheduled jobs, connector codes, admin key, site proxy)',
    meaning: 'Only our own services call these.' },
  admin_signin_failed: { burst: 5,
    label: 'A failed sign-in to the admin dashboard',
    meaning: 'Wrong or expired code for an admin address.' },
  login_failed: { burst: 20,
    label: 'A wrong password',
    meaning: 'Ordinary in ones and twos. Many from one address or on one email is guessing.' },
  auth_rate_limited: { burst: 3,
    label: 'An address hit the sign-in limit',
    meaning: '300 sign-in requests in 15 minutes from one address.' },
  connect_code_wrong: { burst: 10,
    label: 'A wrong assistant connect code',
    meaning: 'Codes are 6 characters and live 15 minutes; many wrong ones is guessing.' },
  setup_code_unchecked: {
    label: 'A store setup code was tapped by someone who is not the owner it was made for',
    meaning: 'It filed a claim for you to check; nothing was approved.' },
  business_receipt_blocked: {
    label: 'A Business purchase that belongs to another account was sent',
    meaning: 'One purchase, one account. Nothing was granted.' },
  media_url_refused: { burst: 10,
    label: 'A picture address outside our storage was refused',
    meaning: 'The apps only send our own uploads.' },
  suspicious_pattern: { burst: 20,
    label: 'A request carried an injection pattern (script, SQL, path tricks)',
    meaning: 'Scanners do this all day; a burst from one address is a targeted look.' },
  unhandled_rejection: { burst: 3,
    label: 'A request made the server throw where nothing caught it',
    meaning: 'A bug a crafted request can reach. The server stayed up.' },
  login_locked: { burst: 3,
    label: 'An email reached 10 wrong passwords in 15 minutes and was locked',
    meaning: 'Password sign-in for that email waits out the 15 minutes, from every address. Once is a person who forgot; again and again on one email is guessing.' },
  sandbox_entitlement: {
    label: 'A test-store (sandbox) purchase unlocked a paid feature on a real account',
    meaning: 'Expected for App Review and TestFlight testers. Anyone else is using a test Apple ID to get Premium or Business free.' },
  account_scan_finding: { urgent: true,
    label: 'The nightly account check found something',
    meaning: 'See the lines below it.' }
};

const HOUR_MS = 60 * 60 * 1000;

const isKnownKind = (kind) => Object.prototype.hasOwnProperty.call(KINDS, kind);

/** Who an event is counted against, most specific first. */
const sourceOf = (event = {}) => event.uid ? `account ${event.uid}` : event.email ? `email ${event.email}` : event.ip ? `address ${event.ip}` : 'unknown';

/**
 * Counts per kind and per source.
 * @param {object[]} events  rows { kind, at, ip, uid, email, count }
 * @returns {{ total: number, kinds: Array<{kind, count, top: Array<{source, count}>}> }}
 */
function summarize(events = []) {
  const byKind = new Map();
  let total = 0;
  for (const event of events) {
    if (!event || !isKnownKind(event.kind)) continue;
    const n = Number(event.count) > 0 ? Number(event.count) : 1;
    total += n;
    if (!byKind.has(event.kind)) byKind.set(event.kind, { kind: event.kind, count: 0, sources: new Map() });
    const row = byKind.get(event.kind);
    row.count += n;
    const source = sourceOf(event);
    row.sources.set(source, (row.sources.get(source) || 0) + n);
  }
  const kinds = [...byKind.values()].map(({ kind, count, sources }) => ({
    kind, count,
    top: [...sources.entries()].map(([source, c]) => ({ source, count: c })).sort((a, b) => b.count - a.count).slice(0, 5)
  })).sort((a, b) => (KINDS[b.kind].urgent ? 1 : 0) - (KINDS[a.kind].urgent ? 1 : 0) || b.count - a.count);
  return { total, kinds };
}

/** The bursts in a summary of ONE hour: [{kind, source, count}] at or over the kind's burst size. */
function bursts(summary) {
  const out = [];
  for (const row of (summary && summary.kinds) || []) {
    const limit = KINDS[row.kind].burst;
    if (!limit) continue;
    for (const top of row.top) if (top.count >= limit) out.push({ kind: row.kind, source: top.source, count: top.count });
  }
  return out;
}

/** The report's text: what happened, what it means, who did it. Plain words. */
function reportText(summary, { title = 'Security watch', findings = [], period = 'the last 24 hours' } = {}) {
  const lines = [`${title}: ${period}`, ''];
  if ((!summary || summary.total === 0) && findings.length === 0) {
    lines.push('All quiet. Nothing suspicious was recorded.');
    return lines.join('\n');
  }
  for (const row of (summary && summary.kinds) || []) {
    const rule = KINDS[row.kind];
    lines.push(`${rule.urgent ? '‼️ ' : ''}${row.count} × ${rule.label}`);
    lines.push(`   ${rule.meaning}`);
    for (const top of row.top) lines.push(`   • ${top.source}: ${top.count}`);
    lines.push('');
  }
  if (findings.length) {
    lines.push('Account check:');
    for (const finding of findings) lines.push(`   • ${finding}`);
    lines.push('');
  }
  lines.push('Details: admin dashboard → Security, or the securityEvents records.');
  return lines.join('\n');
}

module.exports = { KINDS, HOUR_MS, isKnownKind, sourceOf, summarize, bursts, reportText };
