// A points sticker's address, /s/<code>/p (2026-12-05), lands on the same
// page as /s/<code>: only Apple's App Clip card differs between them
jest.mock('../../config/firebase', () => ({ getFirestore: () => ({}), getMessaging: () => ({}), FieldValue: {}, admin: { firestore: { FieldValue: {} } } }));
jest.mock('../../services/rewardService', () => ({ findVenueByCode: async () => null, incrementVenueStats: () => {} }));
const express = require('express');

let server;
let base;
beforeAll(async () => {
  const app = express();
  app.use('/s', require('../stickerPublicRoutes'));
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

test('/s/<code>/p serves the same page as /s/<code>', async () => {
  const plain = await fetch(`${base}/s/WIN123`);
  const points = await fetch(`${base}/s/WIN123/p?t=counter`);
  expect(points.status).toBe(200);
  expect(await points.text()).toBe(await plain.text());
});
