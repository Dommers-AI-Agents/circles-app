const { streamLifetime, managesStream, LONG_MS, SHORT_MS } = require('../sseStreamLife');

describe('sseStreamLife', () => {
  const mid = () => 0.5; // no spread

  test('an older build gets the short lifetime', () => {
    expect(streamLifetime({}, {}, mid)).toEqual({ ms: SHORT_MS, managed: false });
  });

  test('a build that manages its stream gets the long one', () => {
    expect(streamLifetime({ 'x-fc-stream': '2' }, {}, mid)).toEqual({ ms: LONG_MS, managed: true });
    expect(managesStream({ 'x-fc-stream': '1' })).toBe(false);
    expect(managesStream({ 'x-fc-stream': 'abc' })).toBe(false);
  });

  test('lifetimes are spread by 20% either way', () => {
    expect(streamLifetime({}, {}, () => 0).ms).toBe(SHORT_MS * 0.8);
    expect(streamLifetime({}, {}, () => 1).ms).toBe(SHORT_MS * 1.2);
  });

  test('a managed stream always ends before the 600 s platform cut', () => {
    expect(streamLifetime({ 'x-fc-stream': '2' }, {}, () => 1).ms).toBeLessThanOrEqual(580 * 1000);
    expect(streamLifetime({ 'x-fc-stream': '2' }, { SSE_STREAM_SECONDS: '900' }, mid).ms).toBe(580 * 1000);
  });

  test('the two lengths can be set, and 0 turns the cut off', () => {
    expect(streamLifetime({}, { SSE_LEGACY_STREAM_SECONDS: '60' }, mid).ms).toBe(60000);
    expect(streamLifetime({}, { SSE_LEGACY_STREAM_SECONDS: '0' }, mid).ms).toBe(0);
    expect(streamLifetime({ 'x-fc-stream': '2' }, { SSE_STREAM_SECONDS: '0' }, mid).ms).toBe(0);
    expect(streamLifetime({}, { SSE_LEGACY_STREAM_SECONDS: 'nope' }, mid).ms).toBe(SHORT_MS);
  });
});
