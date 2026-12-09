// "Followed by people you know" on people cards (Wes, 2026-12-09)
jest.mock('../../config/firebase', () => ({ getFirestore: () => ({}) }));
jest.mock('../defaultAccounts', () => ({ defaultFollowIds: async () => new Set(['wes']) }));

const { decorateKnownBy, rankKnownFollowers, buildBridgeRank } = require('../knownByService');

const users = {
  target: { followers: ['wes', 'bob', 'ann', 'viewer', 'blocked', 'test', 'cara', 'dan'] },
  lonely: { followers: ['stranger'] },
  ann: { displayName: 'Ann Lee', profilePicture: 'ann.jpg' },
  bob: { displayName: 'Bob Ray' },
  cara: { displayName: 'Cara' },
  dan: { displayName: 'Dan' },
  test: { displayName: 'Tester', isTestAccount: true },
  wes: { displayName: 'Wes' }
};

const reads = [];
const fakeDb = {
  collection: () => ({ doc: (id) => ({ id }) }),
  getAll: async (...args) => {
    const refs = args.filter((a) => a && a.id);
    reads.push(refs.map((r) => r.id));
    return refs.map((r) => ({ id: r.id, exists: !!users[r.id], data: () => users[r.id] }));
  }
};

const viewer = {
  viewerId: 'viewer',
  following: ['wes', 'bob', 'ann', 'blocked', 'test', 'cara', 'dan'],
  connectedIds: ['dan'],
  excludeIds: new Set(['blocked'])
};

beforeEach(() => { reads.length = 0; delete process.env.PEOPLE_KNOWN_BY; });

test('connections come first, then follows in the order they followed', () => {
  const rank = buildBridgeRank({ ...viewer, defaultIds: new Set(['wes']) });
  expect(rankKnownFollowers(users.target.followers, rank, 'target')).toEqual(['dan', 'bob', 'ann', 'test', 'cara']);
});

test('a default account counts only when connected, and comes last', () => {
  const rank = buildBridgeRank({ ...viewer, connectedIds: ['dan', 'wes'], defaultIds: new Set(['wes']) });
  expect(rankKnownFollowers(users.target.followers, rank, 'target')).toEqual(['dan', 'bob', 'ann', 'test', 'cara', 'wes']);
});

test('names up to three people the viewer knows, never a default account, a blocked or a test account', async () => {
  const cards = [{ _id: 'target' }, { id: 'lonely' }];
  await decorateKnownBy(cards, viewer, { db: fakeDb });
  expect(cards[0].knownBy.map((p) => p.displayName)).toEqual(['Dan', 'Bob Ray', 'Ann Lee']);
  expect(cards[0].knownBy[2].profilePicture).toBe('ann.jpg');
  expect(cards[0].knownByCount).toBe(4);
  expect(cards[1].knownBy).toBeUndefined();
});

test('followers already read by the caller are not read again', async () => {
  const cards = [{ id: 'target' }];
  await decorateKnownBy(cards, viewer, { db: fakeDb, followersOf: new Map([['target', ['bob']]]) });
  expect(reads).toEqual([['bob']]);
  expect(cards[0].knownByCount).toBe(1);
});

test('the server switch turns it off', async () => {
  process.env.PEOPLE_KNOWN_BY = 'false';
  const cards = [{ id: 'target' }];
  await decorateKnownBy(cards, viewer, { db: fakeDb });
  expect(cards[0].knownBy).toBeUndefined();
  expect(reads).toEqual([]);
});
