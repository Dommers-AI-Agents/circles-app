const chains = require('../visitChains');

const DAY = 24 * 3600 * 1000;
const NOW = Date.parse('2026-12-18T15:00:00Z');
const at = (daysAgo, hours = 0) => new Date(NOW - daysAgo * DAY - hours * 3600 * 1000).toISOString();
const visit = (id, daysAgo, { actor = 'wes', g = 'ymca', p = 'save-ymca', hours = 0 } = {}) => ({
  _id: id, id, type: 'check_in', actorId: actor, timestamp: at(daysAgo, hours),
  metadata: { globalPlaceId: g, placeId: p }
});
const lookupFrom = (all, { capped = false } = {}) => (row) => ({
  visits: all.filter((v) => v.actorId === row.actorId && chains.samePlace(v, row))
    .sort((a, b) => chains.timeOf(b) - chains.timeOf(a)),
  capped
});

describe('visit chains (one card per person per place)', () => {
  test('Rhino today, yesterday and the day before are one card: the newest, counting 3', () => {
    const all = [visit('c3', 0), visit('c2', 1), visit('c1', 2)];
    const j = chains.judge(all, lookupFrom(all));
    expect(j.get('c3')).toEqual({ folded: false, chain: expect.objectContaining({ visits: 3, recentVisits: 3, routine: true, firstVisit: false, activityIds: ['c3', 'c2', 'c1'] }) });
    expect(j.get('c2')).toEqual({ folded: true });
    expect(j.get('c1')).toEqual({ folded: true });
    const shown = chains.applyJudgement(all, j);
    expect(shown.map((r) => r.id)).toEqual(['c3']);
    expect(shown[0].metadata.visitChain.since).toBe(at(2));
  });

  test('visits two weeks and an hour apart are still one card (Rhino, 2026-12-18)', () => {
    const all = [visit('today', 0), visit('dec4', 14, { hours: 1 }), visit('nov21', 27)];
    const j = chains.judge(all, lookupFrom(all));
    expect(j.get('today').chain.visits).toBe(3);
    expect(j.get('today').chain.recentVisits).toBe(1); // routine counts two weeks only
    expect(j.get('today').chain.routine).toBe(false);
  });

  test('a visit on a later page folds into the newer card it belongs to', () => {
    const all = [visit('c3', 0), visit('c2', 5), visit('c1', 9)];
    const page2 = [all[2]];
    const j = chains.judge(page2, lookupFrom(all));
    expect(j.get('c1')).toEqual({ folded: true });
  });

  test('a gap longer than a month starts a new card', () => {
    const all = [visit('new', 0), visit('old', 40)];
    const j = chains.judge(all, lookupFrom(all));
    expect(j.get('new').folded).toBe(false);
    expect(j.get('new').chain.visits).toBe(1);
    expect(j.get('new').chain.firstVisit).toBe(false); // been before, a month ago
    expect(j.get('old').folded).toBe(false);
  });

  test('a first visit says so; the venue id or the save id is enough to match', () => {
    const one = [visit('only', 0)];
    expect(chains.judge(one, lookupFrom(one)).get('only').chain.firstVisit).toBe(true);
    const mixed = [visit('a', 0, { p: 'save-1' }), { ...visit('b', 1), metadata: { placeId: 'save-1' } }];
    const j = chains.judge(mixed, lookupFrom(mixed));
    expect(j.get('b')).toEqual({ folded: true });
  });

  test('different people and different places never fold together', () => {
    const all = [visit('w', 0), visit('b', 1, { actor: 'brittany' }), visit('r', 1, { g: 'rhino', p: 'save-rhino' })];
    const j = chains.judge(all, lookupFrom(all));
    expect([...j.values()].every((v) => v.folded === false)).toBe(true);
  });

  test('a visit the viewer may not see is neither counted nor folded into', () => {
    const hidden = visit('private', 0);
    const shownVisit = visit('public', 1);
    // The lookup returns only what the viewer may see
    const j = chains.judge([shownVisit], () => ({ visits: [shownVisit], capped: false }));
    expect(j.get('public')).toEqual({ folded: false, chain: expect.objectContaining({ visits: 1 }) });
    expect(hidden).toBeTruthy();
  });

  test('a capped read: an older row past it folds, and a first visit is never claimed', () => {
    const recent = [visit('n1', 0), visit('n2', 1)];
    const old = visit('o', 3);
    const j = chains.judge([recent[0], old], () => ({ visits: recent, capped: true }));
    expect(j.get('o')).toEqual({ folded: true });
    expect(j.get('n1').chain.capped).toBe(true);
    expect(j.get('n1').chain.firstVisit).toBe(false);
  });

  test('other rows pass through untouched', () => {
    const save = { _id: 's', id: 's', type: 'place_added', actorId: 'wes', timestamp: at(0), metadata: { globalPlaceId: 'ymca' } };
    const j = chains.judge([save], lookupFrom([save]));
    expect(j.size).toBe(0);
    expect(chains.applyJudgement([save], j)).toEqual([save]);
  });
});

describe('feed order', () => {
  test('recent stays first: no nudge lets a week-old row pass today', () => {
    const today = { id: 't', type: 'place_liked', actorId: 'x', timestamp: at(0) };
    const weekOld = { id: 'w', type: 'place_added', actorId: 'x', timestamp: at(7) };
    expect(chains.rank([weekOld, today], { closeFriends: new Set(['x']) }).map((r) => r.id)).toEqual(['t', 'w']);
    expect(chains.MAX_NUDGE_HOURS).toBeLessThanOrEqual(12);
  });

  test('within hours, a new place and a first visit go above a routine visit', () => {
    const routine = { ...visit('r', 0, { hours: 1 }), metadata: { visitChain: { routine: true, firstVisit: false } } };
    const firstVisit = { ...visit('f', 0, { hours: 3, g: 'rhino', p: 'x' }), metadata: { visitChain: { routine: false, firstVisit: true } } };
    const newPlace = { id: 'p', type: 'place_added', actorId: 'b', timestamp: at(0, 4) };
    const ranked = chains.rank([routine, firstVisit, newPlace]);
    expect(ranked.map((r) => r.id)).toEqual(['f', 'p', 'r']);
    expect(ranked[0].rankAt).toBe(new Date(chains.timeOf(firstVisit) + 6 * 3600 * 1000).toISOString());
  });

  test('a routine card that just got a new visit is still near the top', () => {
    const routine = { ...visit('r', 0), metadata: { visitChain: { routine: true } } };
    const yesterday = { id: 'y', type: 'photo_uploaded', actorId: 'b', timestamp: at(1) };
    expect(chains.rank([yesterday, routine]).map((r) => r.id)).toEqual(['r', 'y']);
  });
});
