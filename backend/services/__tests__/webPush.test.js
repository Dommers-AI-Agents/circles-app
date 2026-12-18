// Browser notifications (services/webPush.js): where a tap lands, what is
// sent, and which subscriptions are accepted.
jest.mock('../../config/firebase', () => ({ getFirestore: () => ({}) }));
const { webPathFor, payloadFor, cleanSubscription, pushServiceHost } = require('../webPush');

test('a tap lands where the app would land', () => {
  expect(webPathFor({ type: 'new_message', data: { conversationId: 'c1' } })).toBe('/messages/c1');
  expect(webPathFor({ type: 'new_message', data: {} })).toBe('/messages');
  expect(webPathFor({ type: 'connection_request', data: { fromUserId: 'u1' } })).toBe('/people');
  expect(webPathFor({ type: 'connection_accepted', data: { fromUserId: 'u1' } })).toBe('/user/u1');
  expect(webPathFor({ type: 'new_follower', data: { fromUserId: 'u1' } })).toBe('/user/u1');
  expect(webPathFor({ type: 'store_alert', data: { placeId: 'gp1', kind: 'offer' } })).toBe('/place/gp1');
  expect(webPathFor({ type: 'store_nudge', data: {} })).toBe('/rewards');
  expect(webPathFor({ type: 'place_comment', data: { placeId: 'p1', fromUserId: 'u1' } })).toBe('/place/p1');
  expect(webPathFor({ type: 'circle_shared', data: { circleId: 'c9' } })).toBe('/circle/c9');
  expect(webPathFor({ type: 'something_new', data: {} })).toBe('/notifications');
  // An id that isn't an id never becomes part of a path
  expect(webPathFor({ type: 'place_comment', data: { placeId: '../../admin' } })).toBe('/notifications');
});

test('the payload is short and groups by conversation or place', () => {
  const payload = payloadFor({ type: 'new_message', title: 'Sunil', body: 'x'.repeat(900), data: { conversationId: 'c1' } });
  expect(payload).toEqual({ title: 'Sunil', body: 'x'.repeat(300), url: '/messages/c1', tag: 'c1' });
  expect(payloadFor({ type: 'new_follower', data: {} })).toMatchObject({ title: 'FavCircles', body: '', tag: 'new_follower' });
});

test('only a real https subscription with both keys is kept', () => {
  const good = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'k'.repeat(87), auth: 'a'.repeat(22) }, expirationTime: null };
  expect(cleanSubscription(good)).toEqual({ endpoint: good.endpoint, keys: good.keys });
  expect(() => cleanSubscription({ ...good, endpoint: 'http://insecure.example/x' })).toThrow(/aren't valid/);
  expect(() => cleanSubscription({ ...good, endpoint: 'not a url' })).toThrow();
  expect(() => cleanSubscription({ endpoint: good.endpoint, keys: { p256dh: 'k' } })).toThrow();
  expect(() => cleanSubscription(null)).toThrow();
});

// Security audit 2026-12-18: the endpoint is an address this server posts
// to, so only the push services browsers really use are accepted.
test('a subscription is kept only on a browser push service', () => {
  const keys = { p256dh: 'k'.repeat(87), auth: 'a'.repeat(22) };
  for (const endpoint of [
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://fcm.googleapis.com/wp/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAAA',
    'https://wns2-by3p.notify.windows.com/w/?token=abc',
    'https://web.push.apple.com/QAbc',
    'https://api.push.apple.com/3/device/abc'
  ]) {
    expect(pushServiceHost(endpoint)).not.toBe('');
    expect(cleanSubscription({ endpoint, keys })).toEqual({ endpoint, keys });
  }
  for (const endpoint of [
    'https://169.254.169.254/computeMetadata/v1/',
    'https://metadata.google.internal/x',
    'https://localhost/push',
    'https://evil.example/fcm.googleapis.com/send',
    'https://fcm.googleapis.com.evil.example/send',
    'https://evilnotify.windows.com/w',
    'https://user:pw@fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:8443/fcm/send/abc',
    'http://fcm.googleapis.com/fcm/send/abc'
  ]) {
    expect(pushServiceHost(endpoint)).toBe('');
    expect(() => cleanSubscription({ endpoint, keys })).toThrow(/aren't valid/);
  }
});
