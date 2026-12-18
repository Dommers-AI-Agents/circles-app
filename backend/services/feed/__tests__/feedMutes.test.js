jest.mock('../../../config/firebase', () => ({ getFirestore: () => ({}), FieldValue: {} }));
const mutes = require('../feedMutes');

const row = (over = {}) => ({ id: 'a1', type: 'check_in', actorId: 'wes', metadata: { globalPlaceId: 'ymca', placeId: 's1' }, ...over });

describe('feed mutes', () => {
  test('visits: only that person at that place', () => {
    const p = mutes.applyChange(null, { kind: 'visits', actorId: 'wes', placeKey: 'ymca', placeName: 'YMCA' }, { mute: true, viewerId: 'brit' });
    const c = mutes.compile(p);
    expect(mutes.isMuted(row(), c, 'brit')).toBe(true);
    expect(mutes.isMuted(row({ metadata: { globalPlaceId: 'rhino' } }), c, 'brit')).toBe(false);
    expect(mutes.isMuted(row({ type: 'place_added' }), c, 'brit')).toBe(false);
    expect(mutes.isMuted(row({ actorId: 'sal' }), c, 'brit')).toBe(false);
  });

  test("checkIns: all of a person's check-ins, but their new places still show", () => {
    const c = mutes.compile(mutes.applyChange(null, { kind: 'checkIns', actorId: 'wes' }, { mute: true, viewerId: 'brit' }));
    expect(mutes.isMuted(row(), c, 'brit')).toBe(true);
    expect(mutes.isMuted(row({ type: 'place_added' }), c, 'brit')).toBe(false);
  });

  test('person: everything they do; activity: one card', () => {
    let p = mutes.applyChange(null, { kind: 'person', actorId: 'wes' }, { mute: true, viewerId: 'brit' });
    p = mutes.applyChange(p, { kind: 'activity', activityId: 'z9', actorId: 'sal' }, { mute: true, viewerId: 'brit' });
    const c = mutes.compile(p);
    expect(mutes.isMuted(row({ type: 'place_added' }), c, 'brit')).toBe(true);
    expect(mutes.isMuted(row({ id: 'z9', actorId: 'sal' }), c, 'brit')).toBe(true);
    expect(mutes.isMuted(row({ id: 'z8', actorId: 'sal' }), c, 'brit')).toBe(false);
  });

  test('unmute removes; muting twice keeps one entry', () => {
    let p = mutes.applyChange(null, { kind: 'person', actorId: 'wes' }, { mute: true, viewerId: 'brit' });
    p = mutes.applyChange(p, { kind: 'person', actorId: 'wes' }, { mute: true, viewerId: 'brit' });
    expect(p.mutedPeople).toHaveLength(1);
    p = mutes.applyChange(p, { kind: 'person', actorId: 'wes' }, { mute: false, viewerId: 'brit' });
    expect(p.mutedPeople).toHaveLength(0);
  });

  test('refuses bad input and muting yourself; your own rows are never muted', () => {
    expect(() => mutes.applyChange(null, { kind: 'nope', actorId: 'x' }, { mute: true, viewerId: 'b' })).toThrow(expect.objectContaining({ status: 400, code: 'FEED_MUTE_KIND' }));
    expect(() => mutes.applyChange(null, { kind: 'visits', actorId: 'x' }, { mute: true, viewerId: 'b' })).toThrow(expect.objectContaining({ code: 'FEED_MUTE_PLACE' }));
    expect(() => mutes.applyChange(null, { kind: 'person', actorId: 'b' }, { mute: true, viewerId: 'b' })).toThrow(expect.objectContaining({ code: 'FEED_MUTE_SELF' }));
    const c = mutes.compile({ mutedPeople: [{ actorId: 'b' }] });
    expect(mutes.isMuted(row({ actorId: 'b' }), c, 'b')).toBe(false);
  });

  test('an empty list filters nothing', () => {
    const rows = [row(), row({ id: 'a2' })];
    expect(mutes.withoutMuted(rows, mutes.compile(null), 'brit')).toBe(rows);
  });
});

test('one person under either id shape is one person', () => {
  const c = mutes.compile(mutes.applyChange(null, { kind: 'person', actorId: '000454.abc123.2127' }, { mute: true, viewerId: 'brit' }));
  expect(mutes.isMuted({ id: 'x', type: 'place_added', actorId: 'abc123' }, c, 'brit')).toBe(true);
  expect(() => mutes.applyChange(null, { kind: 'person', actorId: 'abc123' }, { mute: true, viewerId: '000454.abc123.2127' }))
    .toThrow(expect.objectContaining({ code: 'FEED_MUTE_SELF' }));
});
