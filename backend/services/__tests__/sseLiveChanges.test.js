const { historyGate } = require('../sseLiveChanges');

describe('historyGate', () => {
  test('only the first snapshot is history', () => {
    const isHistory = historyGate();
    expect([isHistory(), isHistory(), isHistory()]).toEqual([true, false, false]);
  });

  test('each listener gets its own gate', () => {
    const a = historyGate();
    const b = historyGate();
    expect(a()).toBe(true);
    expect(b()).toBe(true);
    expect(a()).toBe(false);
  });
});
