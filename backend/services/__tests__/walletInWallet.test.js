// Wes, 2026-11-28: the App Clip says "View in Apple Wallet" once the card is
// there. Wallet registers a card with us when it's added and unregisters it
// when it's deleted, so "in Wallet" = a registration for its serial.
let mockRegs = [];
let mockFail = false;
const mockDb = {
  collection: () => ({
    where: (field, op, serial) => ({
      limit: () => ({
        get: async () => {
          if (mockFail) throw new Error('down');
          const docs = mockRegs.filter((r) => r.serial === serial);
          return { empty: docs.length === 0 };
        }
      })
    })
  })
};
jest.mock('../../config/firebase', () => ({ getFirestore: () => mockDb }));
jest.mock('../wallet/passCertificate', () => ({ configured: () => true, currentCredentials: () => null, _resetCache: () => {} }));
const wallet = require('../wallet/walletPassService');

beforeEach(() => { mockRegs = []; mockFail = false; });

test('a registration for this customer and store: in Wallet', async () => {
  mockRegs = [{ serial: wallet.serialFor('u1', 'v1') }];
  expect(await wallet.isInWallet('u1', 'v1')).toBe(true);
});

test("another account's card for the same store is not theirs", async () => {
  mockRegs = [{ serial: wallet.serialFor('u2', 'v1') }];
  expect(await wallet.isInWallet('u1', 'v1')).toBe(false);
});

test('no registration, missing ids, or a failed read: not in Wallet', async () => {
  expect(await wallet.isInWallet('u1', 'v1')).toBe(false);
  expect(await wallet.isInWallet(null, 'v1')).toBe(false);
  mockFail = true;
  expect(await wallet.isInWallet('u1', 'v1')).toBe(false);
});
