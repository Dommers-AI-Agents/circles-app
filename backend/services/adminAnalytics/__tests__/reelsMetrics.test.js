const rm = require('../reelsMetrics');

// 3 pm New York on Dec 18
const NOW = new Date('2026-12-18T20:00:00Z');
const at = (daysAgo, hourUtc = 18) => {
  const d = new Date(NOW.getTime() - daysAgo * 86400000);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return d.toISOString();
};
const ev = (over = {}) => ({ key: 'yt:AAAAAAAAAAA', kind: 'youtube', interests: [], dwellMs: 8000, watchedMs: 8000, durationMs: 20000, completed: false, ...over });
const watched = (over) => ev({ dwellMs: 20000, watchedMs: 20000, completed: true, ...over });
const skip = (over) => ev({ dwellMs: 900, watchedMs: 900, ...over });

describe('reels dashboard metrics', () => {
  test('fast-skip share uses isFastSkip and never counts unplayable', () => {
    const rows = rm.flatten([{ uid: 'a', createdAt: at(0), events: [skip(), skip(), watched(), ev({ dwellMs: 100, unplayable: true })] }]);
    const s = rm.summarize(rows);
    expect(s.events).toBe(4);
    expect(s.fastSkips).toBe(2);
    expect(s.fastSkipRate).toBe(0.5);
    expect(s.feedback.unplayable).toBe(1);
    expect(s.unplayableRate).toBe(0.25);
    // completion is over playable events only: 1 of 3
    expect(s.completionRate).toBeCloseTo(1 / 3);
  });

  test('left within 10 seconds is per viewer-day, on total dwell', () => {
    const rows = rm.flatten([
      { uid: 'a', createdAt: at(0), events: [skip(), skip(), skip()] },               // 2.7 s → left fast
      { uid: 'b', createdAt: at(0), events: [skip({ dwellMs: 6000 })] },               // 6 s in one batch...
      { uid: 'b', createdAt: at(0, 19), events: [skip({ dwellMs: 6000 })] },           // ...+6 s later = 12 s: stayed
      { uid: 'a', createdAt: at(1), events: [watched()] }                              // another day: stayed
    ]);
    const s = rm.summarize(rows);
    expect(s.viewers).toBe(2);
    expect(s.viewerDays).toBe(3);
    expect(s.leftWithin10s).toBe(1);
    expect(s.leftWithin10sRate).toBeCloseTo(1 / 3);
    expect(s.reelsPerViewerDay).toBeCloseTo(6 / 3);
  });

  test('daily viewers count distinct people per New York day', () => {
    const batches = [
      { uid: 'a', createdAt: at(0), events: [ev(), ev()] },
      { uid: 'a', createdAt: at(0, 19), events: [ev()] },
      { uid: 'b', createdAt: at(0), events: [ev()] },
      // 02:00 UTC on Dec 18 is still Dec 17 in New York
      { uid: 'c', createdAt: '2026-12-18T02:00:00Z', events: [ev()] },
      { uid: 'old', createdAt: at(30), events: [ev()] }
    ];
    const r = rm.reelsReport({ batches, profiles: [], clips: [], catalogMeta: null }, { now: NOW, days: 14 });
    expect(r.byDay).toHaveLength(14);
    expect(r.byDay[13]).toMatchObject({ day: '2026-12-18', viewers: 2, events: 4 });
    expect(r.byDay[12]).toMatchObject({ day: '2026-12-17', viewers: 1, events: 1 });
    expect(r.totals.viewers).toBe(3); // 'old' is outside the window
  });

  test('test accounts are left out everywhere', () => {
    const r = rm.reelsReport({
      batches: [{ uid: 'a', createdAt: at(0), events: [ev()] }, { uid: 'tester', createdAt: at(0), events: [ev(), ev()] }],
      profiles: [{ uid: 'a', interests: ['food'] }, { uid: 'tester', interests: ['food', 'bars'] }],
      clips: [], catalogMeta: null
    }, { now: NOW, isReal: (u) => u !== 'tester', interestIds: ['food', 'bars'] });
    expect(r.totals.events).toBe(1);
    expect(r.picks.profiles).toBe(1);
    expect(r.picks.rows.find((x) => x.id === 'bars').people).toBe(0);
    expect(JSON.stringify(r)).not.toContain('tester');
  });

  test('kind split: share of events and completion per kind', () => {
    const rows = rm.flatten([{ uid: 'a', createdAt: at(0), events: [
      watched(), skip(), skip(), ev({ unplayable: true }),
      watched({ key: 'm:x', kind: 'moment' }), skip({ key: 'm:y', kind: 'moment' })
    ] }]);
    const [yt, mo] = rm.kindSplit(rows);
    expect(yt).toMatchObject({ kind: 'youtube', events: 4 });
    expect(yt.share).toBeCloseTo(4 / 6);
    expect(yt.completionRate).toBeCloseTo(1 / 3);
    expect(mo).toMatchObject({ kind: 'moment', events: 2, share: 2 / 6, completionRate: 0.5 });
  });

  test('interests by watch time credit each tag and picks separate never-chose from chose-none', () => {
    const rows = rm.flatten([{ uid: 'a', createdAt: at(0), events: [
      watched({ interests: ['food', 'bars'], watchedMs: 30000 }), watched({ interests: ['food'], watchedMs: 10000 }), ev({ interests: [] })
    ] }]);
    const w = rm.interestWatch(rows, { food: 'Food & recipes' });
    expect(w[0]).toMatchObject({ id: 'food', title: 'Food & recipes', watchMs: 40000, events: 2 });
    expect(w.find((x) => x.id === 'bars').watchMs).toBe(30000);
    expect(w.find((x) => x.id === 'none').events).toBe(1);

    const p = rm.interestPicks([{ uid: '1', interests: ['food'] }, { uid: '2', interests: [] }, { uid: '3' }, { uid: '4', interests: null }, { uid: '5', interests: ['food', 'bars'] }],
      { ids: ['food', 'bars', 'pets'] });
    expect(p).toMatchObject({ profiles: 5, chose: 2, choseNone: 1, neverChose: 2 });
    expect(p.rows.map((r) => [r.id, r.people])).toEqual([['food', 2], ['bars', 1], ['pets', 0]]);
  });

  test('verdict: not enough data, healthy, watch and poor from the one thresholds constant', () => {
    const base = { viewers: 12, viewerDays: 50, events: 600, fastSkipRate: 0.3, leftWithin10sRate: 0.1, reelsPerViewerDay: 12, negativeRate: 0.02, unplayableRate: 0.01 };
    expect(rm.verdict({ ...base, viewerDays: 3, events: 40 }).status).toBe('early');
    // two keen people watching every day isn't a signal, however many visits they log
    expect(rm.verdict({ ...base, viewers: 2, viewerDays: 30, events: 1000 }).status).toBe('early');
    expect(rm.verdict(base).status).toBe('healthy');
    const w = rm.verdict({ ...base, fastSkipRate: 0.55 });
    expect(w.status).toBe('watch');
    expect(w.reasons).toEqual(['Swiped away in under 2 s']);
    expect(rm.verdict({ ...base, fastSkipRate: 0.55, reelsPerViewerDay: 3 }).status).toBe('poor');
    expect(rm.verdict({ ...base, leftWithin10sRate: 0.4 }).status).toBe('poor'); // at the line = poor
    expect(rm.verdict({ ...base, reelsPerViewerDay: 8 }).status).toBe('healthy'); // at the line = healthy
    // thresholds live in VERDICT_RULES
    expect(rm.VERDICT_RULES.checks.map((c) => c.key)).toEqual(['fastSkipRate', 'leftWithin10sRate', 'reelsPerViewerDay', 'negativeRate', 'unplayableRate']);
  });

  test('a feature younger than a week has no previous-7 trend and empty data has null rates', () => {
    const r = rm.reelsReport({ batches: [{ uid: 'a', createdAt: at(1), events: [watched()] }], profiles: [], clips: [], catalogMeta: null }, { now: NOW });
    expect(r.trend.last7).toMatchObject({ viewers: 1, events: 1 });
    expect(r.trend.previous7).toBeNull();
    const empty = rm.reelsReport({ batches: [], profiles: [], clips: [], catalogMeta: null }, { now: NOW });
    expect(empty.totals.fastSkipRate).toBeNull();
    expect(empty.totals.leftWithin10sRate).toBeNull();
    expect(empty.verdict.status).toBe('early');
    expect(empty.kinds[0].share).toBeNull();
  });

  test('catalog health counts active/hidden, new and located clips', () => {
    const c = rm.catalogSummary([
      { status: 'active', createdAt: at(2), location: { lat: 35, lng: -80 }, globalPlaceId: 'g1' },
      { status: 'active', createdAt: at(20) },
      { status: 'active', createdAt: at(1), moderationStatus: 'under_review' },
      { status: 'hidden', createdAt: at(3) }
    ], { count: 2, builtAt: '2026-12-18T08:00:00Z', health: { count: 2, addedLast7Days: 1 } }, NOW);
    expect(c).toMatchObject({ total: 4, active: 3, hidden: 1, addedLast7Days: 3, activeAddedLast7Days: 2, located: 1, notLocated: 2, linkedToPlace: 1, underReview: 1, served: 2, builtAt: '2026-12-18T08:00:00Z' });
  });
});
