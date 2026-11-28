jest.mock('../../config/firebase', () => ({ getFirestore: () => ({}) }));

const { FakeFirestore } = require('../../__fixtures__/fakeFirestore');
const { parseSuggestion, submitSuggestion, COLLECTION, MAX_TEXT } = require('../widgetSuggestionService');

const user = { uid: 'wes', email: 'wes@example.com', displayName: 'Wes' };
const good = { text: 'Plant Watering: which plants are due today', source: 'manage', enabledWidgetIds: ['water', 'habits'], appVersion: '1.5.9' };

describe('parseSuggestion', () => {
  test('a good request, trimmed', () => {
    expect(parseSuggestion({ ...good, text: `  ${good.text} \n` })).toEqual(good);
  });
  test('refuses nothing, too little and too much', () => {
    expect(() => parseSuggestion({})).toThrow(expect.objectContaining({ status: 400, code: 'empty' }));
    expect(() => parseSuggestion({ text: '   ' })).toThrow(expect.objectContaining({ code: 'empty' }));
    expect(() => parseSuggestion({ text: 'Plants' })).toThrow(expect.objectContaining({ code: 'too_short' }));
    expect(() => parseSuggestion({ text: 'x'.repeat(MAX_TEXT + 1) })).toThrow(expect.objectContaining({ code: 'too_long' }));
  });
  test('unknown sources, odd widget ids and long versions are tamed', () => {
    const parsed = parseSuggestion({ text: good.text, source: 'evil', enabledWidgetIds: ['water', 'bad id!', 7, 'x'.repeat(41)], appVersion: 'v'.repeat(40) });
    expect(parsed.source).toBe('other');
    expect(parsed.enabledWidgetIds).toEqual(['water']);
    expect(parsed.appVersion).toHaveLength(20);
    expect(parseSuggestion({ text: good.text }).enabledWidgetIds).toEqual([]);
    expect(parseSuggestion({ text: good.text }).appVersion).toBeNull();
  });
});

describe('submitSuggestion', () => {
  const deps = () => {
    const alerts = [];
    return { db: new FakeFirestore({ namespaced: true }), adminAlerts: { alertAdmin: async (a) => { alerts.push(a); return true; } }, alerts };
  };

  test('stores the idea with who sent it and alerts the admin every time', async () => {
    const d = deps();
    const { id } = await submitSuggestion(user, good, d);
    const stored = d.db.rows(COLLECTION).get(id);
    expect(stored).toMatchObject({ userId: 'wes', email: 'wes@example.com', displayName: 'Wes', text: good.text, source: 'manage', enabledWidgetIds: ['water', 'habits'], appVersion: '1.5.9', status: 'new' });
    expect(typeof stored.createdAt).toBe('string');

    expect(d.alerts).toHaveLength(1);
    expect(d.alerts[0]).toMatchObject({ key: `widget_suggestion_${id}`, minIntervalMs: 0, title: 'Widget idea from Wes' });
    expect(d.alerts[0].body).toContain(good.text);
    expect(d.alerts[0].body).toContain('Wes <wes@example.com> (wes)');
    expect(d.alerts[0].body).toContain('Widgets on: water, habits');

    // A second idea is its own alert, not a suppressed repeat
    const second = await submitSuggestion(user, { text: 'Trash & Recycling: which bin goes out tonight' }, d);
    expect(second.id).not.toBe(id);
    expect(d.alerts).toHaveLength(2);
    expect(d.alerts[1].key).toBe(`widget_suggestion_${second.id}`);
    expect(d.alerts[1].body).not.toContain('Widgets on:');
  });

  test('a refused idea stores nothing and alerts nobody', async () => {
    const d = deps();
    await expect(submitSuggestion(user, { text: 'hi' }, d)).rejects.toMatchObject({ status: 400, code: 'too_short' });
    expect(d.db.rows(COLLECTION).size).toBe(0);
    expect(d.alerts).toHaveLength(0);
  });

  test('an account without a name is named by email in the alert', async () => {
    const d = deps();
    await submitSuggestion({ uid: 'u2', email: 'someone@example.com' }, good, d);
    expect(d.alerts[0].title).toBe('Widget idea from someone@example.com');
  });
});
