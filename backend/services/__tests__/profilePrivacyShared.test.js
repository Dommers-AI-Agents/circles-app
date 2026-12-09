// The private-profile list comes from one shared record; the users query runs
// only when that record is missing or a day old.
const makeDb = ({ shared, privateUserIds }) => {
  const calls = { usersQueries: 0, sharedReads: 0, sets: [], updates: [] };
  const ref = {
    get: async () => { calls.sharedReads += 1; return { exists: !!shared, data: () => shared }; },
    update: async (patch) => { if (!shared) throw new Error('NOT_FOUND'); calls.updates.push(patch); }
  };
  const db = {
    collection: (name) => name === 'systemState'
      ? { doc: () => ref }
      : { where: () => ({ select: () => ({ get: async () => { calls.usersQueries += 1; return { docs: privateUserIds.map((id) => ({ id })) }; } }) }) },
    runTransaction: async (fn) => fn({
      get: async () => ({ exists: !!shared, data: () => shared }),
      set: (_ref, value) => { calls.sets.push(value); }
    })
  };
  return { db, calls };
};

describe('profilePrivacy shared record', () => {
  let privacy;
  beforeEach(() => {
    jest.resetModules();
    jest.doMock('../../config/firebase', () => ({
      getFirestore: () => ({}),
      FieldValue: { arrayUnion: (id) => ({ union: id }), arrayRemove: (id) => ({ remove: id }) }
    }));
    privacy = require('../profilePrivacy');
  });

  test('a fresh record is used as it is: one read, no users query', async () => {
    const { db, calls } = makeDb({ shared: { ids: ['a', 'b'], rebuiltAt: Date.now(), updatedAt: 'x' }, privateUserIds: ['zzz'] });
    privacy._setForTests(null);
    const ids = await privacy._loadForTests(db);
    expect([...ids].sort()).toEqual(['a', 'b']);
    expect(calls).toMatchObject({ usersQueries: 0, sharedReads: 1 });
  });

  test('a missing record is rebuilt from the users and written', async () => {
    const { db, calls } = makeDb({ shared: null, privateUserIds: ['a', 'c'] });
    const ids = await privacy._loadForTests(db);
    await new Promise((r) => setImmediate(r));
    expect([...ids].sort()).toEqual(['a', 'c']);
    expect(calls.usersQueries).toBe(1);
    expect(calls.sets[0].ids.sort()).toEqual(['a', 'c']);
  });

  test('a day-old record is rebuilt', async () => {
    const old = Date.now() - 25 * 60 * 60 * 1000;
    const { db, calls } = makeDb({ shared: { ids: ['a'], rebuiltAt: old, updatedAt: 'x' }, privateUserIds: ['a', 'b'] });
    const ids = await privacy._loadForTests(db);
    expect(ids.has('b')).toBe(true);
    expect(calls.usersQueries).toBe(1);
  });

  test('a flip is applied here at once and to the shared record', async () => {
    const { db, calls } = makeDb({ shared: { ids: [], rebuiltAt: Date.now(), updatedAt: 'x' }, privateUserIds: [] });
    privacy._setForTests([]);
    await privacy.recordProfilePrivacy('u1', true, db);
    expect(privacy.isPrivateProfile('u1')).toBe(true);
    expect(calls.updates[0].ids).toEqual({ union: 'u1' });
    await privacy.recordProfilePrivacy('u1', false, db);
    expect(privacy.isPrivateProfile('u1')).toBe(false);
    expect(calls.updates[1].ids).toEqual({ remove: 'u1' });
  });

  test('sharedIsFresh', () => {
    const now = 1_000_000_000_000;
    expect(privacy.sharedIsFresh(null, now)).toBe(false);
    expect(privacy.sharedIsFresh({ ids: [] }, now)).toBe(false);
    expect(privacy.sharedIsFresh({ ids: [], rebuiltAt: now - 1000 }, now)).toBe(true);
    expect(privacy.sharedIsFresh({ ids: [], rebuiltAt: now - 25 * 3600 * 1000 }, now)).toBe(false);
  });
});
