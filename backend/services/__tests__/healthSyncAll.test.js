// The hourly ring sync: longest-waiting first, a few at once, a time limit.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  getFirestore: () => mockDb, FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));

const health = require('../health/healthService');

const NOW = new Date('2026-12-16T10:00:00Z');
const hoursAgo = (h) => new Date(NOW.getTime() - h * 3600000).toISOString();

describe('syncAll', () => {
  beforeEach(() => mockDb.rows(health.CONNECTIONS).clear());
  const ring = (id, lastSyncAt) => mockDb.collection(health.CONNECTIONS).doc(id).set({ oura: { connected: true, ...(lastSyncAt ? { lastSyncAt } : {}) } });

  test('syncs every ring that is due and leaves fresh ones alone', async () => {
    await ring('a', hoursAgo(5)); await ring('b', hoursAgo(3)); await ring('fresh', hoursAgo(0.1)); await ring('never');
    const synced = [];
    const result = await health.syncAll({ now: NOW, sync: async (id) => { synced.push(id); return { synced: true }; } });
    expect(synced.sort()).toEqual(['a', 'b', 'never']);
    expect(result).toMatchObject({ users: 4, synced: 3, skipped: 1, failed: 0, notReached: 0 });
  });

  test('out of time: the ones waiting longest went first', async () => {
    for (let i = 0; i < 12; i++) await ring(`r${String(i).padStart(2, '0')}`, hoursAgo(2 + i)); // eslint-disable-line no-await-in-loop
    let t = 0;
    const synced = [];
    const result = await health.syncAll({
      now: NOW, deadlineMs: 2, clock: () => { t += 1; return t; },
      sync: async (id) => { synced.push(id); return { synced: true }; }
    });
    expect(synced).toContain('r11'); // waiting 13 hours
    expect(synced).not.toContain('r00');
    expect(result.synced + result.notReached).toBe(12);
    expect(result.notReached).toBeGreaterThan(0);
  });

  test('one ring failing does not stop the others', async () => {
    await ring('a', hoursAgo(5)); await ring('b', hoursAgo(4));
    const result = await health.syncAll({ now: NOW, sync: async (id) => { if (id === 'a') throw new Error('oura down'); return { synced: true }; } });
    expect(result).toMatchObject({ synced: 1, failed: 1 });
  });
});
