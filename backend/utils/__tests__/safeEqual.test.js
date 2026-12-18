// Shared-key comparison that cannot throw (security review 2026-12-18)
const { safeEqual } = require('../safeEqual');

describe('safeEqual', () => {
  test('equal strings match, different ones do not', () => {
    expect(safeEqual('s3cret-key', 's3cret-key')).toBe(true);
    expect(safeEqual('s3cret-key', 's3cret-kez')).toBe(false);
    expect(safeEqual('short', 'a much longer value')).toBe(false);
  });
  test('a non-ASCII value of the same character length is refused, not thrown on', () => {
    // 10 characters, 11 bytes: timingSafeEqual on the raw buffers throws
    expect(() => safeEqual('s3cret-ké', 's3cret-key')).not.toThrow();
    expect(safeEqual('é'.repeat(10), 'a'.repeat(10))).toBe(false);
  });
  test('empty and non-string values never match', () => {
    expect(safeEqual('', '')).toBe(false);
    expect(safeEqual(undefined, 'x')).toBe(false);
    expect(safeEqual(null, null)).toBe(false);
    expect(safeEqual(12345, '12345')).toBe(false);
  });
  test('buffers compare by bytes', () => {
    expect(safeEqual(Buffer.from('abc'), 'abc')).toBe(true);
  });
});
