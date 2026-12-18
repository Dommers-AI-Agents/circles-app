const cursor = require('../feedCursor');

const key = (s, n, id) => ({ s, n, id });

describe('feed cursor', () => {
  test('round-trips to the nanosecond', () => {
    const k = key(1800000000, 123456789, 'abc');
    expect(cursor.parse(cursor.encode(k))).toEqual(k);
    expect(cursor.parse(cursor.encode(key(5, 7, 'x')))).toEqual(key(5, 7, 'x'));
  });

  test('order: newer first, then larger id (Firestore name order) within one instant', () => {
    const rows = [key(10, 0, 'a'), key(10, 5, 'b'), key(11, 0, 'c'), key(10, 5, 'z')];
    expect(rows.sort(cursor.compare).map((r) => r.id)).toEqual(['c', 'z', 'b', 'a']);
  });

  test('rows sharing the last card\'s second are never skipped nor repeated', () => {
    // The page ended on "m" at 10.500; "a" and "k" share that second, "q" is earlier in it but newer
    const c = cursor.parse(cursor.encode(key(10, 500, 'm')));
    expect(cursor.isAfter(key(10, 500, 'k'), c)).toBe(true);   // same instant, smaller id: next page
    expect(cursor.isAfter(key(10, 400, 'z'), c)).toBe(true);   // same second, earlier
    expect(cursor.isAfter(key(10, 500, 'm'), c)).toBe(false);  // the card itself
    expect(cursor.isAfter(key(10, 600, 'a'), c)).toBe(false);  // newer: already shown
    expect(cursor.upperBound(c)).toEqual({ inclusive: true, seconds: 10, nanos: 500 });
  });

  test('a phone\'s ISO fallback re-reads the whole second', () => {
    const c = cursor.parse('2026-12-18T15:00:00.000Z');
    expect(c.iso.toISOString()).toBe('2026-12-18T15:00:00.000Z');
    expect(cursor.upperBound(c)).toEqual({ inclusive: false, date: new Date('2026-12-18T15:00:01.000Z') });
    expect(cursor.parse('nonsense')).toBeNull();
    expect(cursor.parse('c1:bad')).toBeNull();
  });

  test('time keys from a Timestamp, a serialized one, or ISO', () => {
    expect(cursor.timeKey({ seconds: 3, nanoseconds: 9 })).toEqual({ s: 3, n: 9 });
    expect(cursor.timeKey({ _seconds: 3, _nanoseconds: 9 })).toEqual({ s: 3, n: 9 });
    expect(cursor.timeKey('1970-01-01T00:00:03.250Z')).toEqual({ s: 3, n: 250000000 });
    expect(cursor.isoOf(key(3, 250000000, 'x'))).toBe('1970-01-01T00:00:03.250Z');
  });
});
