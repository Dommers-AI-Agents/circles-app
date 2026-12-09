// The App Clip's one reminder (2026-10-31) and the clip's preview fields
jest.mock('../../config/firebase', () => ({ getFirestore: () => ({}), getAuth: () => ({}) }));
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const svc = require('../clipReminderService');

const HOUR = 60 * 60 * 1000;
const TOKEN = 'ab'.repeat(32);

describe('clip reminders', () => {
  test('words follow what they have at the store', () => {
    const venue = { venueId: 'v1', venueName: 'Test Bakery' };
    expect(svc.reminderFor({ venue, venuePoints: 25 }).body).toMatch(/points are saved/);
    expect(svc.reminderFor({ venue, venuePoints: 0 }).body).toBe('Get FavCircles to keep Test Bakery on your map.');
    expect(svc.reminderFor({ venue: { genericJoin: true } }).body).toBe('Get FavCircles to start your map.');
  });

  test('due two hours after sign-in, never after Apple’s 8-hour window', () => {
    const row = { sent: false, createdAt: 0, sendAfter: 2 * HOUR };
    expect(svc.isDue(row, HOUR)).toBe(false);
    expect(svc.isDue(row, 2 * HOUR)).toBe(true);
    expect(svc.isDue(row, 8 * HOUR)).toBe(false);
    expect(svc.isDue({ ...row, sent: true }, 3 * HOUR)).toBe(false);
  });

  test('register keeps one row per person; a sent reminder is never re-armed', async () => {
    const db = new FakeFirestore({ namespaced: true });
    await expect(svc.registerDevice('u1', { token: 'nope' }, { db, now: 0 })).rejects.toMatchObject({ code: 'TOKEN_INVALID' });
    await svc.registerDevice('u1', { token: TOKEN, code: 'abc123' }, { db, now: 0 });
    expect(db.rows('clipDevices').get('u1')).toMatchObject({ code: 'ABC123', sendAfter: 2 * HOUR, sent: false, environment: 'production' });
    await db.collection('clipDevices').doc('u1').update({ sent: true });
    await svc.registerDevice('u1', { token: 'cd'.repeat(32), code: 'XYZ999' }, { db, now: HOUR });
    expect(db.rows('clipDevices').get('u1')).toMatchObject({ token: TOKEN, sent: true });
  });

  test('sends once to people without the app; skips installers and stale rows', async () => {
    const db = new FakeFirestore({ namespaced: true });
    db.rows('users').set('u1', { venueBalances: {} });
    db.rows('users').set('u2', { clipInstallConvertedAt: 'yes' });
    db.rows('clipDevices').set('u1', { token: TOKEN, code: 'REG001', environment: 'production', createdAt: 0, sendAfter: 2 * HOUR, sent: false });
    db.rows('clipDevices').set('u2', { token: TOKEN, code: 'REG001', createdAt: 0, sendAfter: 2 * HOUR, sent: false });
    db.rows('clipDevices').set('u3', { token: TOKEN, code: 'REG001', createdAt: -9 * HOUR, sendAfter: -7 * HOUR, sent: false });
    const pushes = [];
    const deps = {
      apns: { configured: () => true, sendAlert: async (p) => { pushes.push(p); return true; } },
      rewardService: {
        findVenueByCode: async () => ({ venueId: 'v1', venueName: 'Test Bakery' }),
        venueBalancesFrom: () => [{ venueId: 'v1', points: 25 }]
      }
    };
    expect(await svc.sendDue({ db, now: 3 * HOUR, deps })).toEqual({ sent: 1, installed: 1, expired: 1 });
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ topic: 'com.favcircles.circles.Clip', title: 'Test Bakery', expiresAt: 8 * HOUR });
    expect(await svc.sendDue({ db, now: 4 * HOUR, deps })).toEqual({ sent: 0, installed: 0, expired: 0 });
  });

  test('without an APNs key nothing is sent or marked', async () => {
    const db = new FakeFirestore({ namespaced: true });
    db.rows('clipDevices').set('u1', { token: TOKEN, createdAt: 0, sendAfter: 0, sent: false });
    const out = await svc.sendDue({ db, now: 3 * HOUR, deps: { apns: { configured: () => false }, rewardService: {} } });
    expect(out.skipped).toMatch(/not configured/);
    expect(db.rows('clipDevices').get('u1').sent).toBe(false);
  });
});

describe('clip preview location', () => {
  test('any stored shape becomes {latitude, longitude}; junk is null', () => {
    jest.isolateModules(() => {
      jest.doMock('../rewardService', () => ({}));
      jest.doMock('../placePhotoService', () => ({ venueCoverUrl: async () => null, venueGallery: async () => ({ globalPlace: null, coverUrl: null, photoUrls: [] }) }));
      const { clipLocation } = require('../../controllers/clipController');
      expect(clipLocation({ latitude: 35.2, longitude: -80.8 })).toEqual({ latitude: 35.2, longitude: -80.8 });
      expect(clipLocation({ _latitude: 35.2, _longitude: -80.8 })).toEqual({ latitude: 35.2, longitude: -80.8 });
      expect(clipLocation({ lat: 1, lng: 2 })).toEqual({ latitude: 1, longitude: 2 });
      expect(clipLocation(null)).toBeNull();
      expect(clipLocation({ latitude: 'x' })).toBeNull();
    });
  });

  test('the preview carries the store photo and location; the generic code neither', async () => {
    let store; let generic;
    await jest.isolateModulesAsync(async () => {
      const venue = { venueId: 'v1', venueName: 'Test Bakery', kind: 'register', location: { latitude: 35, longitude: -80 }, globalPlaceId: 'g1' };
      jest.doMock('../rewardService', () => ({
        findVenueByCode: async (code) => (code === 'JOINUS' ? { venueId: 'g', genericJoin: true } : venue),
        incrementVenueStats: () => {},
        effectiveEarnRate: () => 25
      }));
      jest.doMock('../placePhotoService', () => ({ venueGallery: async () => ({ globalPlace: null, coverUrl: 'https://x/cover.jpg', photoUrls: ['https://x/cover.jpg'] }) }));
      jest.doMock('../ownerSubscriptionService', () => ({ registerScanEarns: async () => ({ earns: true }) }));
      const { getVenuePreview } = require('../../controllers/clipController');
      const call = async (code) => {
        let out;
        await getVenuePreview({ params: { code } }, { status() { return this; }, json(b) { out = b; return this; } });
        return out.data;
      };
      store = await call('REG001');
      generic = await call('JOINUS');
    });
    expect(store).toMatchObject({ coverUrl: 'https://x/cover.jpg', location: { latitude: 35, longitude: -80 }, earnRate: 25 });
    expect(generic).toMatchObject({ generic: true, coverUrl: null, location: null });
  });

  describe('what they are waiting on reaches a clip-only person (Wes, 2026-12-01)', () => {
    const ready = { type: 'waitlist_ready', title: 'Your table is ready at Sal\u2019s', body: 'Head to the host stand.' };
    const setup = () => {
      const db = new FakeFirestore({ namespaced: true });
      const pushes = [];
      const deps = { apns: { configured: () => true, sendAlert: async (p) => { pushes.push(p); return true; } } };
      return { db, pushes, deps };
    };

    test('no app, clip used an hour ago: the clip gets "your table is ready"', async () => {
      const { db, pushes, deps } = setup();
      db.rows('users').set('u1', { deviceTokens: [] });
      db.rows('clipDevices').set('u1', { token: TOKEN, code: 'WIN001', environment: 'production', createdAt: 0, sendAfter: 2 * HOUR, sent: false });
      expect(await svc.sendToClipOnly('u1', ready, { db, deps, now: HOUR })).toBe('sent');
      expect(pushes).toEqual([expect.objectContaining({ deviceToken: TOKEN, topic: svc.CLIP_TOPIC, title: ready.title, body: ready.body, expiresAt: 8 * HOUR })]);
      // The clip's one reminder is still owed
      expect(db.rows('clipDevices').get('u1').sent).toBe(false);
    });

    test('someone with the app is reached there, not twice', async () => {
      const { db, pushes, deps } = setup();
      db.rows('users').set('u1', { deviceTokens: [{ token: 'app', platform: 'ios' }] });
      db.rows('clipDevices').set('u1', { token: TOKEN, createdAt: 0, sent: false });
      expect(await svc.sendToClipOnly('u1', ready, { db, deps, now: HOUR })).toBe('has_app');
      expect(pushes).toEqual([]);
    });

    test('never after the 8 hours, never without a clip, never a nudge', async () => {
      const { db, pushes, deps } = setup();
      db.rows('users').set('u1', {});
      expect(await svc.sendToClipOnly('u1', ready, { db, deps, now: HOUR })).toBe('no_clip');
      db.rows('clipDevices').set('u1', { token: TOKEN, createdAt: 0, sent: false });
      expect(await svc.sendToClipOnly('u1', ready, { db, deps, now: 8 * HOUR })).toBe('expired');
      expect(await svc.sendToClipOnly('u1', { ...ready, type: 'store_nudge' }, { db, deps, now: HOUR })).toBe('not_clip_type');
      expect(pushes).toEqual([]);
    });

    test('a dead clip token is reported, not thrown', async () => {
      const { db } = setup();
      db.rows('users').set('u1', {});
      db.rows('clipDevices').set('u1', { token: TOKEN, createdAt: 0, sent: false });
      const deps = { apns: { configured: () => true, sendAlert: async () => 'gone' } };
      expect(await svc.sendToClipOnly('u1', ready, { db, deps, now: HOUR })).toBe('gone');
    });
  });
});

describe('the reminder names what is waiting (2026-12-09)', () => {
  const svc = require('../clipReminderService');
  const venue = { venueName: 'Test Bakery' };
  test('places they picked', () => {
    expect(svc.reminderFor({ venue: { genericJoin: true }, onboarding: { favoritesSaved: 5 } }).body)
      .toBe('Your 5 places are on your map. Get FavCircles to see them.');
    expect(svc.reminderFor({ venue: null, onboarding: { favoritesSaved: 1 } }).body)
      .toBe('Your place is on your map. Get FavCircles to see it.');
    expect(svc.reminderFor({ venue, venuePoints: 0, onboarding: { favoritesSaved: 3 } }).body)
      .toBe('Your 3 places are on your map. Get FavCircles to see them next to Test Bakery.');
    expect(svc.reminderFor({ venue, venuePoints: 25, onboarding: { favoritesSaved: 2 } }).body)
      .toBe('Your points are saved and your 2 places are on your map. Get FavCircles to see your rewards.');
  });
  test('people they follow, a friend invite, or nothing yet', () => {
    expect(svc.reminderFor({ venue: null, onboarding: { favoritesSaved: 0, followed: 2 } }).body)
      .toBe("You're following 2 locals. Get FavCircles to see their maps.");
    expect(svc.reminderFor({ venue: null, onboarding: { followed: 1 } }).body)
      .toBe("You're following a local. Get FavCircles to see their map.");
    expect(svc.reminderFor({ venue: null, code: 'CONNECT' }).body).toBe("You're connected. Get FavCircles to see your friend's map.");
    expect(svc.reminderFor({ venue: null }).body).toBe('Get FavCircles to start your map.');
  });
});
