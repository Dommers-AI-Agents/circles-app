// The city line on people cards: API cards carry `_id`, internal ones `id`
// (2026-12-08: Saved by / Liked by passed `_id` and never got a city).
const queried = [];
jest.mock('../../config/firebase', () => ({
  getFirestore: () => ({
    collection: () => ({
      where: (_field, _op, userId) => ({
        limit: () => ({
          get: async () => {
            queried.push(userId);
            return {
              empty: false,
              docs: [{ data: () => ({ address: '1 Main St, Charlotte, NC 28202, USA' }) }]
            };
          }
        })
      }),
      doc: () => ({ update: async () => {} })
    })
  })
}));

const { decorateUserCards } = require('../userCardEnrichment');

beforeEach(() => { queried.length = 0; });

test('a card with only _id gets its city from its saves', async () => {
  const cards = [{ _id: 'u1' }];
  await decorateUserCards(cards, { activityReason: false });
  expect(queried).toEqual(['u1']);
  expect(cards[0].location).toBe('Charlotte, NC');
});

test('a card with no id is left alone instead of querying for undefined', async () => {
  const cards = [{ displayName: 'Nobody' }];
  await decorateUserCards(cards, { activityReason: false });
  expect(queried).toEqual([]);
  expect(cards[0].location).toBeUndefined();
});

test('a hidden city stays hidden', async () => {
  const cards = [{ _id: 'u2', location: 'Charlotte, NC', preferences: { showLocation: false } }];
  await decorateUserCards(cards, { activityReason: false });
  expect(cards[0].location).toBeNull();
  expect(queried).toEqual([]);
});
