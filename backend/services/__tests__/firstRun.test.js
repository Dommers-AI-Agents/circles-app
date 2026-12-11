// The first run after signing up in the app (Wes, 2026-12-11: Lance Snipes
// left with no places and nothing said where he stopped), and the "Your
// first place" email for anyone who leaves with an empty map.
jest.mock('../../config/firebase', () => ({ getFirestore: () => ({}) }));
const { eventUpdate } = require('../nextStepService');
const m = require('../adminAnalytics/metrics');
const nudge = require('../firstPlaceNudge');

describe('first-run steps', () => {
  test('recorded per screen with the latest action, on the private doc and the user doc', () => {
    const now = '2026-12-11T02:44:00.000Z';
    const { update, count, userUpdate } = eventUpdate([
      { step: 'first_favorite', kind: 'shown' }, { step: 'first_favorite', kind: 'searched' },
      { step: 'first_favorite', kind: 'skipped' }, { step: 'first_people', kind: 'shown' },
      { step: 'first_favorite', kind: 'hacked' }, { step: 'not_a_step', kind: 'shown' }
    ], { now });
    expect(count).toBe(4);
    expect(update).toMatchObject({ 'firstRun.first_favorite.shown': 1, 'firstRun.first_favorite.skipped': 1, firstRunLast: { step: 'first_people', action: 'shown', at: now } });
    expect(userUpdate).toEqual({ 'firstRun.first_favorite': 'skipped', 'firstRun.first_people': 'shown', firstRunLast: { step: 'first_people', action: 'shown', at: now } });
    // Tour bubbles leave the user doc alone
    expect(eventUpdate([{ step: 'tour_add_places', kind: 'shown' }]).userUpdate).toEqual({});
  });

  test('the person detail lists each screen and where they stopped', () => {
    const s = m.firstRunSummary({ firstRun: { first_favorite: { shown: 1, skipped: 1 } }, firstRunLast: { step: 'first_favorite', action: 'left', at: 'x' } });
    expect(s.steps).toEqual([{ id: 'first_favorite', title: 'The place you love most', shown: 1, taps: ['Skipped'] }]);
    expect(s.last).toMatchObject({ title: 'The place you love most', action: 'Left the app' });
  });

  test('the funnel counts new people by what they did, and where the empty maps stopped', () => {
    const from = new Date('2026-12-01'); const to = new Date('2026-12-31');
    const users = [
      { id: 'a', createdAt: '2026-12-10T00:00:00Z', firstRun: { first_favorite: 'saved', first_notifications: 'allowed' }, firstRunLast: { step: 'first_notifications', action: 'allowed' } },
      { id: 'b', createdAt: '2026-12-10T00:00:00Z', firstRun: { first_favorite: 'skipped' }, firstRunLast: { step: 'first_people', action: 'left' } },
      { id: 'c', createdAt: '2026-12-10T00:00:00Z', firstRun: { first_favorite: 'left' }, firstRunLast: { step: 'first_favorite', action: 'left' } },
      { id: 'd', createdAt: '2026-12-10T00:00:00Z' },
      { id: 'e', createdAt: '2026-11-10T00:00:00Z', firstRun: { first_favorite: 'saved' } }
    ];
    const counts = new Map([['a', { places: 3 }]]);
    const f = m.firstRunFunnel(users, counts, from, to);
    expect([f.signedUp, f.reported]).toEqual([4, 3]);
    const row = (step) => f.rows.find((r) => r.step === step).count;
    expect(row('Saw "the place you love most"')).toBe(3);
    expect(row('Saved their favorite there')).toBe(1);
    expect(row('Skipped it')).toBe(1);
    expect(row('Left the app on that screen')).toBe(1);
    expect(row('Have 3+ places now')).toBe(1);
    expect(f.stoppedAt).toEqual(expect.arrayContaining([{ where: 'Your first people · Left the app', count: 1 }, { where: 'The place you love most · Left the app', count: 1 }]));
  });
});

describe('"Your first place" email', () => {
  const now = Date.parse('2026-12-11T15:41:00Z');
  const lance = { id: 'u1', displayName: 'Lance Snipes', email: 'lance@example.com', createdAt: '2026-12-11T02:43:52.517Z' };

  test('once, the day after signup, only to an empty map', () => {
    expect(nudge.skipReason(lance, 0, now)).toBeNull();
    expect(nudge.skipReason(lance, 1, now)).toBe('has_places');
    expect(nudge.skipReason({ ...lance, firstPlaceNudge: { sentAt: 'x' } }, 0, now)).toBe('already_sent');
    expect(nudge.skipReason(lance, 0, Date.parse('2026-12-11T10:00:00Z'))).toBe('too_new');
    expect(nudge.skipReason(lance, 0, Date.parse('2026-12-20T10:00:00Z'))).toBe('too_old');
    expect(nudge.skipReason({ ...lance, emailPreferences: { startEmails: false } }, 0, now)).toBe('opted_out');
    expect(nudge.skipReason({ ...lance, email: 'x@privaterelay.appleid.com' }, 0, now)).toBe('no_usable_email');
    expect(nudge.skipReason({ ...lance, isTestAccount: true }, 0, now)).toBe('internal');
    expect(nudge.skipReason({ ...lance, mapDigest: { lastSentAt: '2026-12-11T09:00:00Z' } }, 0, now)).toBe('other_email_recently');
  });

  test('names them, shows places near them with a tap to each, and links Add a place', () => {
    const places = [{ globalPlaceId: 'gp1', name: 'Finders\' Coffee', photo: 'https://img/1.jpg', saverCount: 4 }, { globalPlaceId: 'gp2', name: 'Pasta & Provisions', saverCount: 1 }];
    const mail = nudge.buildEmail({ user: lance, places, unsub: 'https://api.favcircles.com/api/email/unsubscribe?x' });
    expect(mail.subject).toBe("Lance, what's the one place you love most?");
    expect(mail.html).toContain('https://api.favcircles.com/place/gp1');
    expect(mail.html).toContain('Saved by 4 people near you');
    expect(mail.html).toContain('Pasta &amp; Provisions');
    expect(mail.html).toContain('https://api.favcircles.com/app/open?path=add-place');
    expect(mail.text).toContain("- Finders' Coffee: https://api.favcircles.com/place/gp1");
    expect(nudge.buildEmail({ user: { displayName: '' }, places: [], unsub: 'u' }).subject).toBe("What's the one place you love most?");
  });
});

describe('the circle saved into last (Add Place default, 2026-12-11)', () => {
  const { newestCircle } = require('../../controllers/users/lastSaveCircleController');
  test('the newest live save in a live circle', () => {
    const saves = [
      { circleId: 'a', createdAt: '2026-12-01T00:00:00Z' },
      { circleId: 'b', createdAt: '2026-12-09T00:00:00Z' },
      { circleId: 'c', createdAt: '2026-12-10T00:00:00Z', deletedAt: 'x' },
      { circleId: 'gone', createdAt: '2026-12-11T00:00:00Z' }
    ];
    expect(newestCircle(saves, new Set(['a', 'b', 'c']))).toBe('b');
    expect(newestCircle([], new Set())).toBeNull();
  });
});
