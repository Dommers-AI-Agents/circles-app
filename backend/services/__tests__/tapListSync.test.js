// Brew Journal tap lists: the Tapi page parser, the beer dedupe key, the
// weak-description rule, and the diff that keeps the weekly refresh to
// "only make updates where needed" (Wes, 2026-12-07).

const { parseTapList, fingerprint, extractTapiBeers } = require('../beer/tapiParser');
const { dedupeKey, beerIdFor } = require('../beer/beerKeys');
const { descriptionIsWeak } = require('../beer/descriptionQuality');
const { planTapListUpdate, itemFromTap, catalogPatchFromTap } = require('../beer/tapListSync');

const row = (over = {}) => ({
  id: 'x', vendorBeerId: 'cbg:1', name: 'Gaelic Ale', brewery_name: 'Highland Brewing Company',
  brewery_cityState: 'Asheville, NC', style: 'Red Ale - American Amber / Red', category: 'Amber/Brown/Red Ales',
  abv: 5.5, ibu: 30, description: 'Balanced malty sweetness with a delicate hop finish, toasty caramel and a clean dry end.',
  menu_name: 'Local (1st Floor)', isLocal: true, tapId: 39, updated_at: '2026-09-15T19:15:08Z',
  drinkContainers: JSON.stringify([{ price: '$2.00', ouncesName: '5oz', ouncesValue: '5.0', calories: 70 }]),
  ...over
});

// A page shaped like Tapi's: the RSC payload split across escaped push() chunks,
// with an empty loading-state "beers":[] before the real list.
function page(rows) {
  const flight = `0:{"beers":[],"isLoading":true}\n5:["$","$Lf",null,{"beers":${JSON.stringify(rows)},"venueId":"cbg"}]`;
  const mid = Math.floor(flight.length / 2);
  const push = (s) => `<script>self.__next_f.push([1,${JSON.stringify(s)}])</script>`;
  return `<html><body>${push(flight.slice(0, mid))}${push(flight.slice(mid))}</body></html>`;
}

describe('tapiParser', () => {
  test('reads beers split across chunks and skips the empty loading array', () => {
    const taps = parseTapList(page([row(), row({ vendorBeerId: 'cbg:2', name: 'Old Brown Dog "Ale" [cask]' })]));
    expect(taps.map(t => t.name)).toEqual(['Gaelic Ale', 'Old Brown Dog "Ale" [cask]']);
    expect(taps[0]).toMatchObject({ brewery: 'Highland Brewing Company', abv: 5.5, ibu: 30, menu: 'Local (1st Floor)', isLocal: true });
    expect(taps[0].pours).toEqual([{ label: '5oz', oz: 5, price: 2, calories: 70 }]);
  });

  test('a page without beers parses to nothing', () => {
    expect(extractTapiBeers('<html>nothing</html>')).toEqual([]);
    expect(parseTapList(page([]))).toEqual([]);
  });

  test('duplicate taps and nameless rows are dropped; silly ABVs become null', () => {
    const taps = parseTapList(page([row(), row(), row({ vendorBeerId: 'cbg:3', name: '' }), row({ vendorBeerId: 'cbg:4', abv: 0 })]));
    expect(taps).toHaveLength(2);
    expect(taps[1].abv).toBeNull();
  });

  test('fingerprint ignores order but sees a price change', () => {
    const a = parseTapList(page([row(), row({ vendorBeerId: 'cbg:2', name: 'B' })]));
    expect(fingerprint(a)).toBe(fingerprint([...a].reverse()));
    const pricier = parseTapList(page([row({ drinkContainers: JSON.stringify([{ price: '$3.00', ouncesName: '5oz', ouncesValue: '5' }]) }), row({ vendorBeerId: 'cbg:2', name: 'B' })]));
    expect(fingerprint(pricier)).not.toBe(fingerprint(a));
  });
});

describe('beerKeys', () => {
  test('brewery company words, case and accents do not split one beer', () => {
    expect(dedupeKey('Sierra Nevada Brewing Co.', 'Hazy Little Thing')).toBe(dedupeKey('sierra nevada', 'HAZY little thing'));
    expect(beerIdFor('Bräu Works Brewery', 'Kölsch')).toBe(beerIdFor('brau', 'kolsch'));
    expect(beerIdFor('Highland', 'Gaelic Ale')).not.toBe(beerIdFor('Highland', 'Black Mocha Stout'));
  });

  test('a brewery made only of noise words keeps its words', () => {
    expect(dedupeKey('The Brewery', 'X')).toBe('the brewery|x');
  });
});

describe('descriptionIsWeak', () => {
  test('empty, short or name-only text is weak', () => {
    expect(descriptionIsWeak(null, {})).toBe(true);
    expect(descriptionIsWeak('Blonde Ale with subtle notes of pineapple', { style: 'Blonde Ale' })).toBe(true);
    expect(descriptionIsWeak('Gaelic Ale is an amber ale by Highland Brewing, ABV 5.5%, IBU 30, amber ale beer.', { name: 'Gaelic Ale', brewery: 'Highland Brewing', style: 'Amber Ale' })).toBe(true);
  });

  test('a real tasting description is kept', () => {
    expect(descriptionIsWeak('Bright citrus and pine up front, a soft bready middle and a long resinous bitter finish that lingers.', { name: 'X' })).toBe(false);
  });
});

describe('planTapListUpdate', () => {
  const tap = (over) => parseTapList(page([row(over)]))[0];
  const stored = (t, over = {}) => ({ ...itemFromTap(t, 'gp1'), onTap: true, ...over });

  test('nothing changed → nothing to write', () => {
    const t = tap();
    expect(planTapListUpdate([stored(t)], [t], 'gp1')).toEqual({ added: [], changed: [], leftTap: [] });
  });

  test('new, changed, back-on-tap and gone beers', () => {
    const kept = tap();
    const moved = tap({ vendorBeerId: 'cbg:2', name: 'Moved', menu_name: 'Rooftop Beer' });
    const back = tap({ vendorBeerId: 'cbg:3', name: 'Back' });
    const gone = tap({ vendorBeerId: 'cbg:4', name: 'Gone' });
    const fresh = tap({ vendorBeerId: 'cbg:5', name: 'Fresh' });
    const existing = [
      stored(kept),
      stored(moved, { menu: 'Local (1st Floor)' }),
      stored(back, { onTap: false }),
      stored(gone),
      stored(tap({ vendorBeerId: 'cbg:6', name: 'Long gone' }), { onTap: false })
    ];
    const plan = planTapListUpdate(existing, [kept, moved, back, fresh], 'gp1');
    expect(plan.added.map(i => i.name)).toEqual(['Fresh']);
    expect(plan.changed.map(i => i.name).sort()).toEqual(['Back', 'Moved']);
    expect(plan.leftTap).toEqual([stored(gone).id]);
  });

  test('catalog patch only fills gaps, never overwrites', () => {
    const t = tap();
    const patch = catalogPatchFromTap({ abv: 6, style: null, description: 'Owner text', tapiIds: [] }, t, 'now');
    expect(patch.abv).toBeUndefined();
    expect(patch.style).toBe(t.style);
    expect(patch.description).toBeUndefined();
    expect(patch.tapiIds).toEqual(['cbg:1']);
    expect(catalogPatchFromTap({ ...t, description: 'x', tapiIds: ['cbg:1'] }, t, 'now')).toEqual({});
  });
});

describe('tastingNoteWriter', () => {
  const { promptFor, cleanNote } = require('../beer/tastingNoteWriter');

  test('the prompt carries only the facts we have', () => {
    expect(promptFor({ name: 'Maximilian', style: 'Lager - Munich Dunkel', abv: 5.3, description: null }))
      .toBe('Beer: Maximilian\nStyle: Lager - Munich Dunkel\nABV: 5.3%');
  });

  test('notes are trimmed, calm and short', () => {
    expect(cleanNote('  Bright and   crisp! Lemon zest on a dry finish. ')).toBe('Bright and crisp. Lemon zest on a dry finish.');
    expect(cleanNote('Too short')).toBeNull();
    const long = cleanNote(`${'Malty caramel sweetness with a toasted bread crust. '.repeat(8)}`);
    expect(long.length).toBeLessThanOrEqual(260);
    expect(long.endsWith('.')).toBe(true);
  });
});
