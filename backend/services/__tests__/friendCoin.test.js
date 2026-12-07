// Friend coins (Wes, 2026-12-05): a printed coin for an early power user. Its
// code is the invite; the owner's signed token never leaves the server, and a
// coin switched off (lost) stops connecting anyone.
const { FakeFirestore, FakeFieldValue } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
jest.mock('../../config/firebase', () => ({
  getFirestore: () => mockDb,
  getStorage: () => ({ bucket: () => ({}) }),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const scanActions = require('../scanActionService');
const { ScanActionService } = scanActions;
const { invitePreview, mapPinsOf } = require('../friendInviteProfile');
const { signInviteToken, coinCodeOf } = require('../connectionRequestPolicy');

const put = (col, id, data) => mockDb.collection(col).doc(id).set(data);
const admin = { uid: 'boss', isSuperUser: true };
const svc = new ScanActionService({ db: mockDb, now: () => Date.parse('2026-12-05T18:00:00Z') });

beforeEach(async () => {
  for (const name of ['scanActions', 'users']) mockDb.rows(name).clear();
  await put('users', 'jamie', { displayName: 'Jamie Rivera', firstName: 'Jamie', placesCount: 9 });
});

test('only staff make coins; the name defaults to the first name', async () => {
  await expect(svc.createFriendCoin({ uid: 'jamie' }, { userId: 'jamie' })).rejects.toMatchObject({ status: 403 });
  const coin = await svc.createFriendCoin(admin, { userId: 'jamie' });
  expect(coin.name).toBe('Jamie');
  expect(coin.url).toMatch(/^https:\/\/api\.favcircles\.com\/q\/[23456789A-HJKMNP-Z]{8}$/);
  const named = await svc.createFriendCoin(admin, { userId: 'jamie', name: '  Jamie R.  ' });
  expect(named.name).toBe('Jamie R.');
  await expect(svc.createFriendCoin(admin, { userId: 'nobody' })).rejects.toMatchObject({ status: 404 });
});

test('a scan shows who it connects to, and never hands out the signed token', async () => {
  const coin = await svc.createFriendCoin(admin, { userId: 'jamie' });
  const seen = await svc.resolve(coin.code, null);
  expect(seen.kind).toBe('friendCoin');
  expect(seen.friend).toMatchObject({ userId: 'jamie', firstName: 'Jamie', inviteValid: true });
  expect(JSON.stringify(seen)).not.toContain(signInviteToken('jamie'));
  // Older clips fall back to a guide's words, never the store-setup ones
  expect(seen.guide).toMatchObject({ title: 'Meet Jamie', appGuide: 'friendCoin' });
});

test('the code stands in for the invite only while the coin is on, and only for its owner', async () => {
  const coin = await svc.createFriendCoin(admin, { userId: 'jamie' });
  expect(await svc.coinInviteToken(coin.code.toLowerCase(), 'jamie')).toBe(signInviteToken('jamie'));
  expect(await svc.coinInviteToken(coin.code, 'someoneElse')).toBeNull();
  expect(await svc.coinInviteToken('ZZZZZZZZ', 'jamie')).toBeNull();

  await svc.setFriendCoinActive(coin.code, false);
  expect(await svc.coinInviteToken(coin.code, 'jamie')).toBeNull();
  expect((await svc.resolve(coin.code, null)).friend.inviteValid).toBe(false);
  await svc.setFriendCoinActive(coin.code, true);
  expect(await svc.coinInviteToken(coin.code, 'jamie')).toBe(signInviteToken('jamie'));
});

test('the clip preview accepts a coin code in place of the token', async () => {
  const coin = await scanActions.createFriendCoin(admin, { userId: 'jamie' });
  expect((await invitePreview('jamie', `coin:${coin.code}`, { db: mockDb })).inviteValid).toBe(true);
  expect((await invitePreview('jamie', 'coin:ZZZZZZZZ', { db: mockDb })).inviteValid).toBe(false);
  expect((await invitePreview('jamie', null, { db: mockDb })).inviteValid).toBe(false);
});

test('a coin has nothing to "complete" (connecting goes through /connections/invite)', async () => {
  const coin = await svc.createFriendCoin(admin, { userId: 'jamie' });
  await expect(svc.complete(coin.code, { uid: 'friend' })).rejects.toMatchObject({ status: 400 });
});

test('coins list newest first, per person', async () => {
  await put('users', 'other', { displayName: 'Other' });
  await svc.createFriendCoin(admin, { userId: 'jamie' });
  await svc.createFriendCoin(admin, { userId: 'other' });
  expect((await svc.listFriendCoins('jamie')).map((c) => c.userId)).toEqual(['jamie']);
  expect((await svc.listFriendCoins()).length).toBe(2);
  expect((await svc.listFriendCoins('jamie'))[0]).toMatchObject({ ownerName: 'Jamie Rivera', nfcWrittenAt: null });
});

test('writing the NFC chip is recorded on the coin', async () => {
  const coin = await svc.createFriendCoin(admin, { userId: 'jamie' });
  const out = await svc.markFriendCoinWritten(coin.code);
  expect((await svc.listFriendCoins('jamie'))[0].nfcWrittenAt).toBe(out.nfcWrittenAt);
  await expect(svc.markFriendCoinWritten('ZZZZZZZZ')).rejects.toMatchObject({ status: 404 });
});

test('map pins come only from the visible list and need a spot', () => {
  const pins = mapPinsOf([
    { id: 'a', name: 'A', category: 'cafe', location: { lat: 35.2, lng: -80.8 }, notes: 'n', photoUrl: 'p' },
    { id: 'b', name: 'B', location: null }
  ]);
  expect(pins).toEqual([{ id: 'a', name: 'A', category: 'cafe', location: { lat: 35.2, lng: -80.8 } }]);
});

test('"coin:<code>" is the only coin form an invite takes', () => {
  expect(coinCodeOf('coin:AB23CD45')).toBe('AB23CD45');
  expect(coinCodeOf('AB23CD45')).toBeNull();
  expect(coinCodeOf('coin:../x')).toBeNull();
  expect(coinCodeOf(undefined)).toBeNull();
});

describe('friend coin App Clip card words (Wes, 2026-12-07)', () => {
  const { friendCoinCopy } = require('../friendCoinClipCard');
  const { TITLE_MAX, SUBTITLE_MAX } = require('../appClipExperienceService');
  test('names the owner within Apple’s limits', () => {
    const c = friendCoinCopy('Brittany');
    expect(c.title).toBe('Brittany wants to connect');
    expect(c.subtitle).toBe('See Brittany’s favorite places and share yours.');
    expect(c.hook).toEqual(['Brittany’s map.', 'Now yours too.']);
  });
  test('a name too long for the title or subtitle drops the name, never cuts it', () => {
    const c = friendCoinCopy('Bartholomewsworth');
    expect(c.title).toBe('A friend wants to connect');
    expect(c.subtitle).toBe('See Bartholomewsworth\u2019s favorite places and share yours.');
    expect(friendCoinCopy('Maximilianalexander').subtitle).toBe('See their favorite places and share yours.');
    for (const n of ['', 'Al', 'Christopherson', 'Bartholomewsworth']) {
      const w = friendCoinCopy(n);
      expect(w.title.length).toBeLessThanOrEqual(TITLE_MAX);
      expect(w.subtitle.length).toBeLessThanOrEqual(SUBTITLE_MAX);
    }
  });
});
