// The daily "Your first place" run: pages, a time limit, the same recipients.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));
const mockSent = [];
jest.mock('../emailService', () => ({ sendEmail: jest.fn(async (m) => { mockSent.push(m.to); }) }));
jest.mock('../networkLovedPlaces', () => ({ nearbyForViewer: jest.fn(async () => []) }));

const nudge = require('../firstPlaceNudge');

const NOW = Date.parse('2026-12-16T10:00:00Z');
const daysAgo = (d) => new Date(NOW - d * 86400000).toISOString();
const user = (id, extra = {}) => mockDb.collection('users').doc(id)
  .set({ email: `${id}@example.com`, displayName: id, createdAt: daysAgo(2), ...extra });

describe('first place email run', () => {
  beforeEach(() => {
    ['users', 'places'].forEach((c) => mockDb.rows(c).clear());
    mockSent.length = 0;
  });

  test('reaches everyone due across pages, and nobody else', async () => {
    for (let i = 0; i < 7; i++) await user(`new${i}`, { createdAt: daysAgo(1 + i * 0.5) }); // eslint-disable-line no-await-in-loop
    await user('old', { createdAt: daysAgo(9) });
    await user('fresh', { createdAt: daysAgo(0.1) });
    await user('done', { firstPlaceNudge: { sentAt: 'x' } });
    await user('saver');
    await mockDb.collection('places').doc('p').set({ addedBy: 'saver' });

    const result = await nudge.run({ db: mockDb, now: NOW, pageSize: 3 });
    expect(mockSent.sort()).toEqual([0, 1, 2, 3, 4, 5, 6].map((i) => `new${i}@example.com`));
    expect(result.sent).toBe(7);
    expect(result.stoppedEarly).toBe(false);
    expect(result.results.find((r) => r.userId === 'saver').reason).toBe('has_places');
    expect(result.results.find((r) => r.userId === 'fresh').reason).toBe('too_new');

    // The next day's run sends nothing twice
    mockSent.length = 0;
    await nudge.run({ db: mockDb, now: NOW, pageSize: 3 });
    expect(mockSent).toEqual([]);
  });

  test('out of time: the oldest sign-ups were reached, the rest wait for the next run', async () => {
    for (let i = 0; i < 20; i++) await user(`u${String(i).padStart(2, '0')}`, { createdAt: daysAgo(6 - i * 0.2) }); // eslint-disable-line no-await-in-loop
    let t = 0;
    const clock = () => { t += 1; return t; }; // each look at the clock is one tick
    const first = await nudge.run({ db: mockDb, now: NOW, pageSize: 50, deadlineMs: 2, clock });
    expect(first.stoppedEarly).toBe(true);
    expect(first.sent).toBeGreaterThan(0);
    expect(first.sent).toBeLessThan(20);
    expect(mockSent).toContain('u00@example.com'); // signed up longest ago
    const second = await nudge.run({ db: mockDb, now: NOW, pageSize: 50 });
    expect(first.sent + second.sent).toBe(20);
    expect(new Set(mockSent).size).toBe(20);
  });
});
