// How Are You health (Wes, 2026-12-11): Oura + Apple Health merged into one
// day, heads-ups judged against the person's own usual, and never a daily
// notification (one a day at most, each kind at most every 3 days).
const { fromOura, fromAppleHealth, merge } = require('../health/healthDays');
const { signalsFor, headsUp, baseline } = require('../health/healthSignals');

const day = (n) => new Date(Date.UTC(2026, 11, 1 + n)).toISOString().slice(0, 10);
const usualDays = (count, extra = {}) => Array.from({ length: count }, (_, i) => ({
  day: day(i), sleepScore: 80, readinessScore: 78, sleepMinutes: 450, lowestHeartRate: 55, steps: 6000, ...extra
}));

describe('healthDays', () => {
  test('Oura collections become one day each; the main sleep period describes the night', () => {
    const days = fromOura({
      dailySleep: [{ day: '2026-12-10', score: 82 }],
      dailyReadiness: [{ day: '2026-12-10', score: 75, temperature_deviation: 0.2 }],
      dailyActivity: [{ day: '2026-12-10', score: 70, steps: 6400, active_calories: 300, non_wear_time: 1200 }],
      dailySpo2: [{ day: '2026-12-10', spo2_percentage: { average: 96.5 }, breathing_disturbance_index: 3 }],
      sleep: [
        { day: '2026-12-10', type: 'late_nap', total_sleep_duration: 1800 },
        { day: '2026-12-10', type: 'long_sleep', total_sleep_duration: 25200, deep_sleep_duration: 3600, efficiency: 88, lowest_heart_rate: 52, average_hrv: 41 }
      ]
    })['2026-12-10'];
    expect(days).toMatchObject({ sleepScore: 82, readinessScore: 75, steps: 6400, nonWearMinutes: 20, spo2: 96.5, sleepMinutes: 420, deepMinutes: 60, lowestHeartRate: 52, averageHrv: 41 });
  });

  test('Apple Health days are validated; Oura wins where both have a value', () => {
    expect(fromAppleHealth({ day: 'yesterday', steps: 10 })).toBeNull();
    const h = fromAppleHealth({ day: '2026-12-10', steps: 7000, restingHeartRate: 999, sleepMinutes: 400, hack: 1 });
    expect(h.fields).toEqual({ steps: 7000, sleepMinutes: 400 });
    expect(merge({ steps: 6400 }, h.fields)).toEqual({ steps: 6400, sleepMinutes: 400 });
  });
});

describe('signalsFor', () => {
  const today = day(20);
  const history = usualDays(20);

  test('an ordinary night says nothing', () => {
    expect(signalsFor([...history, { day: today, sleepScore: 79, readinessScore: 77, sleepMinutes: 440, lowestHeartRate: 56 }], today, { localHour: 12, hasRing: true })).toEqual([]);
  });

  test('a rough night, low readiness, fever-like temperature and low oxygen', () => {
    const kinds = signalsFor([...history, { day: today, sleepScore: 52, readinessScore: 50, temperatureDeviation: 1.3, spo2: 90 }], today, { hasRing: true })
      .map((s) => s.kind);
    expect(kinds).toEqual(['low_sleep', 'low_readiness', 'temperature', 'spo2']);
  });

  test('resting heart rate must be up two nights running', () => {
    const one = [...history.slice(0, 19), { day: day(19), lowestHeartRate: 55 }, { day: today, lowestHeartRate: 64 }];
    expect(signalsFor(one, today).map((s) => s.kind)).not.toContain('heart_rate');
    const two = [...history.slice(0, 19), { day: day(19), lowestHeartRate: 63 }, { day: today, lowestHeartRate: 64 }];
    expect(signalsFor(two, today).map((s) => s.kind)).toContain('heart_rate');
  });

  test('no ring data counts only with a ring that is usually worn, and only after 11', () => {
    expect(signalsFor(history, today, { localHour: 9, hasRing: true })).toEqual([]);
    expect(signalsFor(history, today, { localHour: 11, hasRing: true }).map((s) => s.kind)).toEqual(['no_data']);
    expect(signalsFor(history, today, { localHour: 11, hasRing: false })).toEqual([]);
  });

  test('a very quiet day is judged on yesterday, which is finished', () => {
    const days = [...history.slice(0, 19), { day: day(19), steps: 900, sleepMinutes: 450 }, { day: today, sleepMinutes: 450 }];
    expect(signalsFor(days, today).map((s) => s.kind)).toEqual(['quiet_day']);
  });

  test('needs five days of history before judging anything against "usual"', () => {
    const short = [...usualDays(3), { day: today, sleepScore: 40, readinessScore: 40 }];
    expect(signalsFor(short, today).map((s) => s.kind)).toEqual([]);
    expect(baseline(usualDays(5), day(5), 'sleepScore')).toBe(80);
  });
});

describe('headsUp: never a daily notification', () => {
  const s = (kind) => ({ kind, text: kind });
  test('one a day at most', () => {
    expect(headsUp([s('low_sleep')], [{ dayKey: '2026-12-10', kinds: ['spo2'] }], '2026-12-10')).toBeNull();
  });
  test('the same kind not again within 3 days; a new kind still goes', () => {
    const history = [{ dayKey: '2026-12-08', kinds: ['low_sleep'] }];
    expect(headsUp([s('low_sleep')], history, '2026-12-10')).toBeNull();
    expect(headsUp([s('low_sleep'), s('spo2')], history, '2026-12-10').map((x) => x.kind)).toEqual(['spo2']);
    expect(headsUp([s('low_sleep')], history, '2026-12-11').map((x) => x.kind)).toEqual(['low_sleep']);
  });
  test('nothing to say, nothing sent', () => {
    expect(headsUp([], [], '2026-12-10')).toBeNull();
  });
});

describe('ouraClient', () => {
  const oura = require('../health/ouraClient');
  beforeEach(() => { process.env.OURA_CLIENT_ID = 'cid'; process.env.OURA_CLIENT_SECRET = 'sec'; });

  test('the sign-in link asks only for what the dashboard uses', () => {
    const url = new URL(oura.authorizeUrl('STATE'));
    expect(url.origin + url.pathname).toBe('https://cloud.ouraring.com/oauth/authorize');
    expect(url.searchParams.get('scope')).toBe('daily heartrate spo2 personal');
    expect(url.searchParams.get('redirect_uri')).toBe('https://api.favcircles.com/api/oura/callback');
  });

  test('a refused refresh means sign in again; pages are followed; a missing scope is just empty', async () => {
    await expect(oura.refresh('used', { fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) }) }))
      .rejects.toMatchObject({ reconnect: true });
    const pages = [{ data: [1, 2], next_token: 'n' }, { data: [3], next_token: null }];
    let call = 0;
    const seen = [];
    const rows = await oura.collection('t', 'daily_sleep', { startDate: 'a', endDate: 'b', fetchImpl: async (url, opts) => {
      seen.push(opts.headers['User-Agent']);
      return { ok: true, status: 200, json: async () => pages[call++] };
    } });
    expect(rows).toEqual([1, 2, 3]);
    expect(seen.every(Boolean)).toBe(true);
    expect(await oura.collection('t', 'daily_spo2', { startDate: 'a', endDate: 'b', fetchImpl: async () => ({ ok: false, status: 403 }) })).toEqual([]);
  });
});
