const { sharedCache, boundedMap } = require('../sharedCache');

describe('sharedCache', () => {
  test('people asking at once share one load', async () => {
    const cache = sharedCache({ ttlMs: 1000 });
    let loads = 0;
    const load = () => new Promise((resolve) => setTimeout(() => resolve(++loads), 5));
    const answers = await Promise.all([cache.get('a', load), cache.get('a', load), cache.get('a', load)]);
    expect(answers).toEqual([1, 1, 1]);
  });

  test('an answer is reused until it is too old', async () => {
    const cache = sharedCache({ ttlMs: 1000 });
    let loads = 0;
    const load = async () => ++loads;
    expect(await cache.get('a', load, 0)).toBe(1);
    expect(await cache.get('a', load, 999)).toBe(1);
    expect(await cache.get('a', load, 1000)).toBe(2);
  });

  test('a failed load is not kept', async () => {
    const cache = sharedCache({ ttlMs: 1000 });
    await expect(cache.get('a', async () => { throw new Error('down'); })).rejects.toThrow('down');
    expect(await cache.get('a', async () => 'ok')).toBe('ok');
  });

  test('the oldest answer goes when it is full', async () => {
    const cache = sharedCache({ ttlMs: 1000, max: 2 });
    await cache.get('a', async () => 1, 0);
    await cache.get('b', async () => 2, 0);
    await cache.get('c', async () => 3, 0);
    expect(cache.size()).toBe(2);
    let reloaded = false;
    await cache.get('a', async () => { reloaded = true; return 1; }, 1);
    expect(reloaded).toBe(true);
  });
});

describe('boundedMap', () => {
  test('forgets its oldest entry past the limit', () => {
    const map = boundedMap(2);
    map.set('a', 1); map.set('b', 2); map.set('a', 3); map.set('c', 4);
    expect([...map.keys()]).toEqual(['a', 'c']);
  });
});
