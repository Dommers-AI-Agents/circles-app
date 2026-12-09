const { countOf } = require('../firestoreCount');

describe('countOf', () => {
  test('uses the count when the query has one', async () => {
    const get = jest.fn();
    const query = { count: () => ({ get: async () => ({ data: () => ({ count: 7 }) }) }), get };
    expect(await countOf(query)).toBe(7);
    expect(get).not.toHaveBeenCalled();
  });

  test('reads when the count fails', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const query = { count: () => ({ get: async () => { throw new Error('nope'); } }), get: async () => ({ size: 3 }) };
    expect(await countOf(query)).toBe(3);
    spy.mockRestore();
  });

  test('reads when the query cannot count', async () => {
    expect(await countOf({ get: async () => ({ size: 2 }) })).toBe(2);
  });
});
