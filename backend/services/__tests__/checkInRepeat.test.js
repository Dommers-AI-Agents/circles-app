const { findRepeatedCheckIn, isRunning, samePlace, saysSomethingNew } = require('../checkInRepeat');

const now = new Date('2026-12-16T19:00:00.000Z');
const finders = { latitude: 35.2144825, longitude: -80.8592872 };

const running = (overrides = {}) => ({
  id: 'first',
  placeId: 'save1',
  globalPlaceId: 'venue1',
  placeName: "Finders' Coffee",
  location: { _latitude: finders.latitude, _longitude: finders.longitude },
  message: '',
  notifiedUsers: [],
  notifiedGroups: [],
  isPrivate: false,
  showInActivityFeed: true,
  audience: null,
  audienceListId: null,
  active: true,
  createdAt: '2026-12-16T18:39:23.824Z',
  endTime: '2026-12-16T20:39:23.824Z',
  ...overrides,
});

const incoming = (overrides = {}) => ({
  placeId: 'save1',
  placeName: "Finders' Coffee",
  location: finders,
  message: '',
  notifiedUsers: [],
  notifiedGroups: [],
  isPrivate: false,
  showInActivityFeed: true,
  audience: null,
  audienceListId: null,
  ...overrides,
});

describe('checkInRepeat', () => {
  test('a second check-in at the same place 20 minutes later is the same visit', () => {
    expect(findRepeatedCheckIn([running()], incoming(), now).id).toBe('first');
  });

  test('a check-in that has ended or run out is not running', () => {
    expect(isRunning(running(), now)).toBe(true);
    expect(isRunning(running({ active: false }), now)).toBe(false);
    expect(isRunning(running({ endTime: '2026-12-16T18:59:00.000Z' }), now)).toBe(false);
    expect(findRepeatedCheckIn([running({ active: false })], incoming(), now)).toBeNull();
    expect(findRepeatedCheckIn([running({ endTime: '2026-12-16T18:59:00.000Z' })], incoming(), now)).toBeNull();
  });

  test('another place is its own check-in', () => {
    const other = incoming({ placeId: 'save2', placeName: 'Leroy Fox - South End', location: { latitude: 35.2103, longitude: -80.8601 } });
    expect(findRepeatedCheckIn([running()], other, now)).toBeNull();
  });

  test("someone else's save of the same venue matches by name and spot", () => {
    expect(samePlace(running(), incoming({ placeId: 'theirSave' }))).toBe(true);
    expect(samePlace(running(), incoming({ placeId: undefined, placeName: 'finders coffee' }))).toBe(true);
  });

  test('the same name across town is a different place', () => {
    const farAway = incoming({ placeId: undefined, location: { latitude: 35.30, longitude: -80.75 } });
    expect(samePlace(running(), farAway)).toBe(false);
  });

  test('a typed place with no location matches only another with none', () => {
    expect(samePlace(running({ placeId: null, globalPlaceId: null, location: null }), incoming({ placeId: undefined, location: null }))).toBe(true);
    expect(samePlace(running({ placeId: null, globalPlaceId: null }), incoming({ placeId: undefined, location: null }))).toBe(false);
  });

  test('a note, people to tell, or a different audience makes it a new check-in', () => {
    expect(saysSomethingNew(running(), incoming())).toBe(false);
    expect(saysSomethingNew(running(), incoming({ message: 'Here till 3' }))).toBe(true);
    expect(saysSomethingNew(running(), incoming({ notifiedUsers: ['friend'] }))).toBe(true);
    expect(saysSomethingNew(running(), incoming({ notifiedGroups: ['chat'] }))).toBe(true);
    expect(saysSomethingNew(running(), incoming({ isPrivate: true }))).toBe(true);
    expect(saysSomethingNew(running(), incoming({ showInActivityFeed: false }))).toBe(true);
    expect(saysSomethingNew(running(), incoming({ audience: 'innerCircle', audienceListId: 'list1' }))).toBe(true);
    expect(findRepeatedCheckIn([running()], incoming({ message: 'Here till 3' }), now)).toBeNull();
  });

  test('the newest running check-in is the one answered with', () => {
    const older = running({ id: 'older', createdAt: '2026-12-16T18:10:00.000Z' });
    expect(findRepeatedCheckIn([older, running()], incoming(), now).id).toBe('first');
  });
});
