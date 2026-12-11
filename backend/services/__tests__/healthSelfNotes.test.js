// Health & Body notes to yourself (Wes, 2026-12-11: "Opt in for pushes"):
// nothing unless switched on, at most one a day, never "ring not worn".
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb, FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue }));
const mockSends = [];
jest.mock('../notifyQuiet', () => ({ sendInBackground: (userId, payload) => mockSends.push({ userId, ...payload }) }));
const health = require('../health/healthService');

const NOW = new Date('2026-12-21T15:00:00Z');
const day = (n) => new Date(Date.UTC(2026, 11, 1 + n)).toISOString().slice(0, 10);

async function seed({ notify }) {
  for (const c of ['healthConnections', 'healthDays', 'healthAlerts']) mockDb.rows(c).clear();
  mockSends.length = 0;
  await mockDb.collection('healthConnections').doc('u').set({ userId: 'u', prefs: { notify, timezone: 'America/New_York' }, oura: { connected: true, lastSyncAt: NOW.toISOString() } });
  for (let i = 0; i < 20; i++) {
    await mockDb.collection('healthDays').doc(`u_${day(i)}`).set({ userId: 'u', day: day(i), sleepScore: 80, sleepMinutes: 450 });
  }
  await mockDb.collection('healthDays').doc(`u_${day(20)}`).set({ userId: 'u', day: day(20), sleepScore: 50, sleepMinutes: 400 });
}

test('nothing unless notes are on', async () => {
  await seed({ notify: false });
  expect(await health.evaluateSelf('u', { now: NOW })).toBeNull();
  expect(mockSends).toHaveLength(0);
});

test('on: one note, to yourself only, and not twice the same day', async () => {
  await seed({ notify: true });
  const sent = await health.evaluateSelf('u', { now: NOW });
  expect(sent.map((s) => s.kind)).toEqual(['low_sleep']);
  expect(mockSends).toEqual([expect.objectContaining({ userId: 'u', type: 'health_note', data: expect.objectContaining({ widgetId: 'health' }) })]);
  expect(await health.evaluateSelf('u', { now: new Date(NOW.getTime() + 3600e3) })).toBeNull();
  expect(mockSends).toHaveLength(1);
});

test('a missing night is not a note to yourself', async () => {
  await seed({ notify: true });
  mockDb.rows('healthDays').delete(`u_${day(20)}`);
  expect(await health.evaluateSelf('u', { now: NOW })).toBeNull();
});
