// The switches a staging / load-test copy of the server runs with: no email,
// no push (and no email in a push's place), no admin alerts. Unset, as in
// production, each path behaves as it always did.
const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const mockDb = new FakeFirestore({ namespaced: true });
const mockSend = jest.fn(async (m) => ({ successCount: (m.tokens || []).length, failureCount: 0, responses: (m.tokens || []).map(() => ({ success: true })) }));
jest.mock('../../config/firebase', () => ({
  getFirestore: () => mockDb,
  getMessaging: () => ({ sendEachForMulticast: mockSend }),
  FieldValue: require('../../__fixtures__/fakeFirestore').FakeFieldValue
}));
const mockMaybeEmail = jest.fn();
jest.mock('../emailFallback', () => ({ maybeEmail: mockMaybeEmail }));
jest.mock('../sseService', () => ({ notifyUser: jest.fn() }));
jest.mock('../badgeService', () => ({ computeBadgeCount: jest.fn(async () => 3) }));
const mockSmtpSend = jest.fn(async () => ({ messageId: 'real-1' }));
const mockCreateTransport = jest.fn(() => ({ sendMail: mockSmtpSend, verify: async () => true, use: jest.fn() }));
jest.mock('nodemailer', () => ({ createTransport: mockCreateTransport, version: 'test' }));
jest.mock('../emailTracking', () => ({ instrumentMail: (mailOptions) => ({ mailOptions, sendId: null, kind: null, links: 0 }) }));
jest.mock('../emailHealth', () => ({ record: jest.fn() }));
jest.mock('../emailSuppression', () => ({ transportPlugin: jest.fn() }));

const SWITCHES = ['OUTBOUND_EMAIL_DISABLED', 'PUSH_DISABLED', 'ADMIN_ALERTS_DISABLED'];
const SMTP = { EMAIL_SERVICE: 'custom', SMTP_HOST: 'smtp.example.test', SMTP_USER: 'u', SMTP_PASS: 'p', SMTP_FALLBACK_HOST: 'backup.example.test', SMTP_FALLBACK_USER: 'u', SMTP_FALLBACK_PASS: 'p' };
const saved = {};

beforeAll(() => {
  [...SWITCHES, ...Object.keys(SMTP)].forEach((k) => { saved[k] = process.env[k]; });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => {
  Object.entries(saved).forEach(([k, v]) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  jest.restoreAllMocks();
});
beforeEach(async () => {
  SWITCHES.forEach((k) => delete process.env[k]);
  Object.assign(process.env, SMTP);
  jest.clearAllMocks();
  mockDb.rows('notifications').clear();
  mockDb.rows('users').clear();
  mockDb.rows('adminAlerts').clear();
  await mockDb.collection('users').doc('amanda').set({
    displayName: 'Amanda', email: 'amanda@example.test',
    deviceTokens: [{ token: 'ios-token-aaaaaaaaaaaaaaaaaaaaaaaa', platform: 'ios' }]
  });
});

/** A fresh email service, built under the environment as it is now. */
const freshEmailService = () => {
  let service;
  jest.isolateModules(() => { service = require('../emailService'); });
  return service;
};

describe('OUTBOUND_EMAIL_DISABLED', () => {
  test('unset: mail goes to the configured route, as before', async () => {
    const email = freshEmailService();
    expect(mockCreateTransport).toHaveBeenCalledTimes(2); // main + backup
    const result = await email.sendEmail({ to: 'a@example.test', subject: 'Hi', html: '<p>Hi</p>' });
    expect(result).toEqual({ success: true, messageId: 'real-1' });
    expect(mockSmtpSend).toHaveBeenCalledTimes(1);
  });

  test('on: no route to a mail server is built, and no kind of mail leaves', async () => {
    process.env.OUTBOUND_EMAIL_DISABLED = '1';
    const email = freshEmailService();
    expect(mockCreateTransport).not.toHaveBeenCalled();
    expect(email.fallbackTransporter).toBeNull();
    expect(email.isConfigured).toBe(false);
    // account mail, user-triggered mail, and the code that uses the transporter directly
    expect(await email.sendEmail({ to: 'a@example.test', subject: 'Reset', html: 'x' })).toEqual({ success: false, skipped: 'disabled' });
    expect(await email.sendEmail({ to: 'a@example.test', subject: 'Invite', html: 'x', userTriggered: true })).toEqual({ success: false, skipped: 'disabled' });
    expect(await email.sendWithRetry({ to: 'a@example.test', subject: 'Direct' })).toMatchObject({ skipped: 'disabled' });
    expect(await email.transporter.sendMail({ to: 'a@example.test' })).toMatchObject({ skipped: 'disabled' });
    await email.sendLoginCodeEmail('a@example.test', '123456');
    expect(mockSmtpSend).not.toHaveBeenCalled();
  });

  test('switched on after start: the send paths still refuse', async () => {
    const email = freshEmailService();
    process.env.OUTBOUND_EMAIL_DISABLED = '1';
    expect(await email.sendEmail({ to: 'a@example.test', subject: 'Hi', html: 'x' })).toEqual({ success: false, skipped: 'disabled' });
    expect(mockSmtpSend).not.toHaveBeenCalled();
  });

  test('only "1" turns it on', async () => {
    process.env.OUTBOUND_EMAIL_DISABLED = 'false';
    const email = freshEmailService();
    await email.sendEmail({ to: 'a@example.test', subject: 'Hi', html: 'x' });
    expect(mockSmtpSend).toHaveBeenCalledTimes(1);
  });
});

describe('PUSH_DISABLED', () => {
  const notifications = require('../notificationService');
  const push = { type: 'care_watcher_invite', title: 'Wes invited you', body: 'Check in on Sal', data: { planId: 'p1' } };

  test('unset: the push is sent and the email stand-in is asked, as before', async () => {
    const result = await notifications.sendToUser('amanda', push);
    expect(result).toMatchObject({ success: true, successCount: 1 });
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockMaybeEmail).toHaveBeenCalledTimes(1);
  });

  test('on: nothing is sent and no email takes its place, but the bell row is still written', async () => {
    process.env.PUSH_DISABLED = '1';
    const result = await notifications.sendToUser('amanda', push);
    expect(result).toEqual({ success: false, error: 'Push disabled' });
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockMaybeEmail).not.toHaveBeenCalled();
    expect([...mockDb.rows('notifications').values()]).toHaveLength(1);
  });

  test('on: the silent badge update is not sent', async () => {
    process.env.PUSH_DISABLED = '1';
    await notifications.updateBadgeCount('amanda');
    expect(mockSend).not.toHaveBeenCalled();
    delete process.env.PUSH_DISABLED;
    await notifications.updateBadgeCount('amanda');
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  test('on: the direct APNs, browser and Wallet senders answer "not sent" without connecting', async () => {
    process.env.PUSH_DISABLED = '1';
    const before = { id: process.env.APNS_KEY_ID, key: process.env.APNS_KEY_P8_B64, pub: process.env.WEB_PUSH_PUBLIC_KEY, priv: process.env.WEB_PUSH_PRIVATE_KEY };
    Object.assign(process.env, { APNS_KEY_ID: 'K', APNS_KEY_P8_B64: 'eA==', WEB_PUSH_PUBLIC_KEY: 'pub', WEB_PUSH_PRIVATE_KEY: 'priv' });
    try {
      expect(await require('../apnsDirect').sendAlert({ deviceToken: 'abc', topic: 't', title: 'T', body: 'B' })).toBe(false);
      expect(await require('../webPush').sendToUser('amanda', push)).toEqual({ sent: 0 });
      expect(await require('../wallet/walletPassService').pushUpdate('abc')).toBe(false);
    } finally {
      const restore = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
      restore('APNS_KEY_ID', before.id); restore('APNS_KEY_P8_B64', before.key);
      restore('WEB_PUSH_PUBLIC_KEY', before.pub); restore('WEB_PUSH_PRIVATE_KEY', before.priv);
    }
  });

  test('on: the server hands out a messaging client that sends nothing', async () => {
    process.env.PUSH_DISABLED = '1';
    const real = jest.requireActual('../../config/firebase');
    const silent = real.getMessaging();
    expect(await silent.sendEachForMulticast({ tokens: ['a', 'b'] })).toEqual({ successCount: 0, failureCount: 0, responses: [] });
    expect(await silent.send({ token: 'a' })).toBe('push-disabled');
  });
});

describe('ADMIN_ALERTS_DISABLED', () => {
  const { alertAdmin } = require('../adminAlerts');
  const deps = () => {
    const sent = { emails: [], pushes: [] };
    return {
      db: mockDb, sent,
      emailService: { sendEmail: async (m) => { sent.emails.push(m); } },
      notificationService: { sendToUserWithRecord: async (uid, n) => { sent.pushes.push({ uid, n }); } }
    };
  };

  test('unset: the alert is emailed, as before', async () => {
    const d = deps();
    expect(await alertAdmin({ key: 'spike', title: 'T', body: 'B' }, d)).toBe(true);
    expect(d.sent.emails).toHaveLength(1);
  });

  test('on: nobody is alerted and nothing is written', async () => {
    process.env.ADMIN_ALERTS_DISABLED = '1';
    const d = deps();
    expect(await alertAdmin({ key: 'spike', title: 'T', body: 'B' }, d)).toBe(false);
    expect(d.sent.emails).toHaveLength(0);
    expect(d.sent.pushes).toHaveLength(0);
    expect(mockDb.rows('adminAlerts').size).toBe(0);
  });

  test('on: the admin notices about claims and new subscribers are not sent', async () => {
    process.env.ADMIN_ALERTS_DISABLED = '1';
    const notifications = require('../notificationService');
    await mockDb.collection('users').doc('wes').set({ email: 'sgroiwes@gmail.com', deviceTokens: [{ token: 't', platform: 'ios' }] });
    await notifications.notifyStoreClaimSubmitted({ venueName: 'Sal\'s', userId: 'amanda' }, 'claim1');
    await notifications.notifyAdminPremiumSignup({ scope: 'premium', userId: 'amanda', status: 'active' });
    expect(mockSend).not.toHaveBeenCalled();
    expect([...mockDb.rows('notifications').values()]).toHaveLength(0);
  });
});
