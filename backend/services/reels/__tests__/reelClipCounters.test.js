// Watch counts for shared clips are added up and written once per clip.
const mockUpdates = [];
let mockFail = null;
jest.mock('../../../config/firebase', () => ({
  getFirestore: () => ({
    collection: () => ({
      doc: (id) => ({
        update: async (inc) => {
          if (mockFail) throw mockFail;
          mockUpdates.push([id, inc]);
        }
      })
    })
  }),
  FieldValue: { increment: (n) => ({ inc: n }) }
}));

const counters = require('../reelClipCounters');

describe('reelClipCounters', () => {
  beforeEach(() => { mockUpdates.length = 0; mockFail = null; counters._reset(); });

  test('many batches for one clip become one write', async () => {
    const t0 = Date.now();
    await counters.add(new Map([['clipA', { views: 1, completes: 1 }]]), t0);
    await counters.add(new Map([['clipA', { views: 1 }], ['clipB', { views: 1, likes: 0 }]]), t0 + 1000);
    expect(mockUpdates).toEqual([]); // nothing written yet
    await counters.flush();
    expect(mockUpdates).toEqual([
      ['clipA', { 'stats.views': { inc: 2 }, 'stats.completes': { inc: 1 } }],
      ['clipB', { 'stats.views': { inc: 1 } }]
    ]);
    expect(await counters.flush()).toBe(0);
  });

  test('a batch arriving after the wait writes what is held', async () => {
    const t0 = Date.now();
    await counters.add(new Map([['clipA', { views: 1 }]]), t0);
    await counters.add(new Map([['clipA', { views: 1 }]]), t0 + counters.FLUSH_MS);
    expect(mockUpdates).toEqual([['clipA', { 'stats.views': { inc: 2 } }]]);
  });

  test('a failed write is kept for the next try; a clip that is gone is dropped', async () => {
    await counters.add(new Map([['clipA', { views: 3 }]]));
    mockFail = new Error('deadline exceeded');
    await counters.flush();
    expect(counters._pending().get('clipA')).toEqual({ views: 3 });
    mockFail = Object.assign(new Error('NOT_FOUND: no document to update'), { code: 5 });
    await counters.flush();
    expect(counters._pending().size).toBe(0);
  });
});
