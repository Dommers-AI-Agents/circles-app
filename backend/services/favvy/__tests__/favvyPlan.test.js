const plan = require('../plan');
const { isHouseAccount, HOUSE_ACCOUNT_EMAIL } = require('../../houseAccount');
const m = require('../../adminAnalytics/metrics');

const place = (over = {}) => ({
  name: 'Amelie\'s', address: '2424 N Davidson St, Charlotte, NC', category: 'cafe', googlePlaceId: 'g1', globalPlaceId: 'v1',
  location: { type: 'Point', coordinates: [-80.81, 35.24] }, privacy: 'followCircle', notes: 'my usual', userRating: 5, tags: ['date'], ...over
});
const open = { privacy: 'public' };

describe('what Favvy may copy', () => {
  test('a business in a public circle on an un-narrowed save', () => {
    expect(plan.isCopyable(place(), open)).toBe(true);
    expect(plan.isCopyable(place({ privacy: 'public' }), open)).toBe(true);
  });
  test('never from a circle that is not public', () => {
    for (const privacy of ['myNetwork', 'innerCircle', 'private']) expect(plan.isCopyable(place(), { privacy })).toBe(false);
  });
  test('never a save its owner narrowed', () => {
    for (const privacy of ['private', 'innerCircle', 'myNetwork']) expect(plan.isCopyable(place({ privacy }), open)).toBe(false);
  });
  test('never an address, an unsorted pin, a deleted save or a place Google does not list', () => {
    expect(plan.isCopyable(place({ category: 'other' }), open)).toBe(false);
    expect(plan.isCopyable(place({ googlePlaceId: null }), open)).toBe(false);
    expect(plan.isCopyable(place({ globalPlaceId: null }), open)).toBe(false);
    expect(plan.isCopyable(place({ deletedAt: '2026-01-01' }), open)).toBe(false);
    expect(plan.isCopyable(place(), { privacy: 'public', deletedAt: '2026-01-01' })).toBe(false);
  });
  test('never a place named by its street address, whatever its category', () => {
    expect(plan.isCopyable(place({ name: '8106 Plockton Ln', address: '8106 Plockton Ln, Charlotte, NC 28277', category: 'service' }), open)).toBe(false);
    expect(plan.isCopyable(place({ name: '822 Ideal Way', address: 'Charlotte, NC', category: 'retail' }), open)).toBe(false);
    expect(plan.isCopyable(place({ name: '300 East', address: '300 East Blvd, Charlotte, NC' }), open)).toBe(true);
    expect(plan.isCopyable(place({ name: '7th Street Public Market', address: '224 E 7th St, Charlotte, NC' }), open)).toBe(true);
  });
  test('the save body carries the venue and nothing personal', () => {
    const body = plan.saveBodyFor(place(), 'c1');
    expect(Object.keys(body).sort()).toEqual(['address', 'category', 'circleId', 'enrichFromGoogle', 'globalPlaceId', 'googlePlaceId', 'location', 'name']);
    expect(body.enrichFromGoogle).toBe(false);
  });
});

describe('the daily pick', () => {
  const venues = [{ globalPlaceId: 'a', savers: 1 }, { globalPlaceId: 'b', savers: 3 }, { globalPlaceId: 'c', savers: 3 }];
  test('most shared first, never one she has', () => {
    expect(plan.pickDailyVenue(venues, new Set(['b', 'c']), '2026-12-18').globalPlaceId).toBe('a');
    expect(['b', 'c']).toContain(plan.pickDailyVenue(venues, new Set(), '2026-12-18').globalPlaceId);
  });
  test('the same day picks the same place; nothing new is null', () => {
    const first = plan.pickDailyVenue(venues, new Set(), '2026-12-18');
    expect(plan.pickDailyVenue(venues.slice().reverse(), new Set(), '2026-12-18')).toEqual(first);
    expect(plan.pickDailyVenue(venues, new Set(['a', 'b', 'c']), '2026-12-18')).toBeNull();
  });
  test('circles by category', () => {
    expect(plan.dailyCircleName('cafe')).toBe('Charlotte Coffee');
    expect(plan.dailyCircleName('healthcare')).toBe('Charlotte Finds');
  });
});

test('the house account is known by its flag or its email', () => {
  expect(isHouseAccount({ email: HOUSE_ACCOUNT_EMAIL.toUpperCase() })).toBe(true);
  expect(isHouseAccount({ isHouseAccount: true })).toBe(true);
  expect(isHouseAccount({ email: 'someone@example.com' })).toBe(false);
  expect(isHouseAccount(undefined)).toBe(false);
});

describe('daily activity rows', () => {
  const now = new Date('2026-12-18T20:00:00Z');
  const data = {
    users: [{ id: 'u1', createdAt: '2026-12-18T15:00:00Z' }, { id: 'test', createdAt: '2026-12-18T15:00:00Z' }],
    places: [{ addedBy: 'u1', createdAt: '2026-12-18T16:00:00Z' }, { addedBy: 'fav', createdAt: '2026-12-18T16:30:00Z' }, { addedBy: 'test', createdAt: '2026-12-18T16:00:00Z' }],
    checkIns: [{ userId: 'u1', createdAt: '2026-12-17T16:00:00Z' }],
    moments: [{ userId: 'u2', createdAt: '2026-12-18T03:00:00Z' }], // 10 pm on the 17th in New York
    activities: [{ actorId: 'u1', timestamp: { _seconds: Date.parse('2026-12-18T16:00:00Z') / 1000 } }, { actorId: 'fav', timestamp: new Date('2026-12-18T16:30:00Z') }]
  };
  const out = m.dailyActivity(data, { days: 14, now, isReal: (id) => ['u1', 'u2'].includes(id), houseId: 'fav', log: [{ date: '2026-12-18', status: 'saved', name: 'Amelie\'s', circleName: 'Charlotte Coffee' }] });
  const today = out.rows[out.rows.length - 1];
  const yesterday = out.rows[out.rows.length - 2];
  test('people and Favvy are counted apart, test accounts not at all', () => {
    expect(today).toMatchObject({ day: '2026-12-18', newUsers: 1, placesSaved: 1, feedRows: 1, favvySaves: 1, favvyFeedRows: 1, activePeople: 1, favvyShare: 0.5 });
    expect(today.favvyDid).toBe('Saved Amelie\'s to Charlotte Coffee');
  });
  test('days are New York days', () => {
    expect(yesterday).toMatchObject({ day: '2026-12-17', checkIns: 1, moments: 1, activePeople: 2 });
  });
  test('the week and the week before', () => {
    expect(out.rows).toHaveLength(14);
    expect(out.week).toMatchObject({ days: 7, placesSaved: 1, checkIns: 1, quietDays: 6 });
    expect(out.previousWeek).toMatchObject({ days: 7, feedRows: 0, quietDays: 7 });
  });
});
