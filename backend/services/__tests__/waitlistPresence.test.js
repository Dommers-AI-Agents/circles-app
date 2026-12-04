// The proof of being at the store for its line (2026-12-04)
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
jest.mock('../../config/firebase', () => ({ getFirestore: () => ({}) }));
const presence = require('../waitlistPresence');

test('a scan counts for an hour', () => {
  const now = new Date('2026-12-04T18:00:00Z');
  const ago = (m) => new Date(now.getTime() - m * 60000).toISOString();
  expect(presence.SCAN_WINDOW_MINUTES).toBe(60);
  expect(presence.isRecent(ago(1), now)).toBe(true);
  expect(presence.isRecent(ago(60), now)).toBe(true);
  expect(presence.isRecent(ago(61), now)).toBe(false);
  expect(presence.isRecent(null, now)).toBe(false);
  expect(presence.isRecent('nonsense', now)).toBe(false);
});

test("the web QR page's token is for that store only", () => {
  const token = presence.signWebToken('v1');
  expect(presence.verifyWebToken(token, 'v1')).toBe(true);
  expect(presence.verifyWebToken(token, 'v2')).toBe(false);
  expect(presence.verifyWebToken('', 'v1')).toBe(false);
  expect(presence.verifyWebToken(token + 'x', 'v1')).toBe(false);
});

test('the refusal tells them what to do', () => {
  expect(presence.scanFirstMessage("Sal's Bakery")).toBe("Scan the QR code at Sal's Bakery to join the line.");
});
