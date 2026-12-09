/**
 * How many documents a query matches, without reading them.
 *
 * `query.get().size` bills one read per matching document; a count is billed
 * per thousand index entries. The badge and the bell are asked for on every
 * app open and on a timer, so they count (capacity audit, 2026-12-09).
 *
 * Falls back to reading when the count cannot be run, so a count never fails
 * something a read would have answered.
 */
async function countOf(query) {
  if (typeof query.count === 'function') {
    try {
      const snapshot = await query.count().get();
      const n = Number(snapshot.data().count);
      if (Number.isFinite(n)) return n;
    } catch (error) {
      console.error('⚠️ count() failed, reading instead:', error.message);
    }
  }
  return (await query.get()).size;
}

module.exports = { countOf };
