// Security audit 2026-12-18: the size check of a direct video link (an
// address a signed-in person typed) only ever calls a public https address.
const mockAxios = { head: jest.fn(), get: jest.fn() };
jest.mock('axios', () => mockAxios);
const oembed = require('../oembedService');
const { headPublic, resolvePublic } = require('../../utils/safeImageFetch');

const lookupTo = (address) => async () => [{ address, family: 4 }];

test('the guarded HEAD refuses private, link-local and metadata addresses, and anything not https', async () => {
  const head = jest.fn(async () => ({ status: 200, headers: {} }));
  for (const url of ['https://169.254.169.254/latest/meta-data/v.mp4', 'https://10.0.0.5/v.mp4', 'https://127.0.0.1/v.mp4',
    'https://[::1]/v.mp4', 'http://example.com/v.mp4', 'https://example.com:8080/v.mp4', 'https://user:pw@example.com/v.mp4']) {
    await expect(headPublic(url, { head })).rejects.toMatchObject({ status: 400 });
  }
  // A public name that resolves inside our network
  await expect(headPublic('https://rebind.example/v.mp4', { head, lookup: lookupTo('169.254.169.254') })).rejects.toMatchObject({ status: 400 });
  await expect(headPublic('https://metadata.google.internal/v.mp4', { head, lookup: lookupTo('169.254.169.254') })).rejects.toMatchObject({ status: 400 });
  expect(head).not.toHaveBeenCalled();
});

test('a public address is asked on the address that was checked', async () => {
  const head = jest.fn(async () => ({ status: 200, headers: { 'content-length': '1234' } }));
  const answer = await headPublic('https://cdn.example/v.mp4', { head, lookup: lookupTo('93.184.216.34') });
  expect(answer.headers['content-length']).toBe('1234');
  expect(head.mock.calls[0][0]).toMatchObject({ address: '93.184.216.34' });
  expect((await resolvePublic('https://cdn.example/v.mp4', { lookup: lookupTo('93.184.216.34') })).address).toBe('93.184.216.34');
});

describe('fetchDirectVideoMetadata', () => {
  afterEach(() => jest.restoreAllMocks());

  test('goes through the guarded HEAD, never axios', async () => {
    const spy = jest.spyOn(oembed, 'headPublic').mockResolvedValue({ status: 200, headers: { 'content-length': '5000' } });
    const meta = await oembed.fetchDirectVideoMetadata('https://cdn.example/clips/a.mp4');
    expect(spy).toHaveBeenCalledWith('https://cdn.example/clips/a.mp4', expect.any(Object));
    expect(mockAxios.head).not.toHaveBeenCalled();
    expect(meta).toMatchObject({ platform: 'direct', title: 'a.mp4', fileSize: 5000, videoUrl: 'https://cdn.example/clips/a.mp4', isDirectVideo: true });
  });

  test('an address inside our network is never called; the answer just has no size', async () => {
    const meta = await oembed.fetchDirectVideoMetadata('https://169.254.169.254/computeMetadata/v1/a.mp4');
    expect(mockAxios.head).not.toHaveBeenCalled();
    expect(meta).toMatchObject({ platform: 'direct', fileSize: null, isDirectVideo: true });
  });

  test('a redirect is not followed: no size', async () => {
    jest.spyOn(oembed, 'headPublic').mockResolvedValue({ status: 302, headers: { location: 'https://10.0.0.1/x', 'content-length': '9' } });
    expect((await oembed.fetchDirectVideoMetadata('https://cdn.example/a.mp4')).fileSize).toBeNull();
  });
});
