// What a scan is worth at THIS store, in the store's own terms (Wes,
// 2026-10-29): the cheapest reward on the menu, and how far a balance is
// from it. Pure; the app's Logic/RewardsAvailability has the same rule for
// the screens it draws itself, so the two never disagree.

/** Live offers, cheapest first; never the ones switched off or free. */
const rewardLadder = (offers) => (offers || [])
  .filter((o) => o && o.active !== false && Number.isInteger(o.pointsCost) && o.pointsCost > 0 && o.title)
  .map((o) => ({ offerId: o.offerId, title: String(o.title).trim(), pointsCost: o.pointsCost }))
  .sort((a, b) => a.pointsCost - b.pointsCost);

/** The first thing points buy here, or null when the store has no offers. */
const firstReward = (offers) => rewardLadder(offers)[0] || null;

/**
 * The reward a balance is working toward: the cheapest one still out of
 * reach; or, once something is affordable, the best one they can take now.
 * `visitsLeft` counts register scans at the earn rate (null when unknown).
 */
const nextReward = (offers, venueBalance, earnRate) => {
  const ladder = rewardLadder(offers);
  if (!ladder.length) return null;
  const balance = Math.max(0, Number(venueBalance) || 0);
  const affordable = ladder.filter((o) => o.pointsCost <= balance);
  if (affordable.length) {
    const best = affordable[affordable.length - 1];
    return { ...best, remaining: 0, visitsLeft: 0, canRedeem: true };
  }
  const next = ladder[0];
  const remaining = next.pointsCost - balance;
  const rate = Number(earnRate);
  const visitsLeft = Number.isFinite(rate) && rate > 0 ? Math.ceil(remaining / rate) : null;
  return { ...next, remaining, visitsLeft, canRedeem: false };
};

/** "Free coffee" → "a free coffee"; titles already starting with a/an/the/your keep theirs. */
const article = (title) => {
  const t = String(title || '').trim();
  if (!t) return t;
  const lower = t.toLowerCase();
  if (['a ', 'an ', 'the ', 'your ', 'free!'].some((p) => lower.startsWith(p))) return t;
  const vowel = 'aeiou'.includes(lower[0]);
  return `${vowel ? 'an' : 'a'} ${t[0].toLowerCase()}${t.slice(1)}`;
};

/** "75 more points for a free coffee · about 3 more purchases" / "You've got enough for a free coffee". */
const nextRewardLine = (reward) => {
  if (!reward) return null;
  if (reward.canRedeem) return `You've got enough for ${article(reward.title)}. Tap Redeem in FavCircles to use it.`;
  let line = `${reward.remaining} more ${reward.remaining === 1 ? 'point' : 'points'} for ${article(reward.title)}`;
  if (reward.visitsLeft > 0) line += ` · about ${reward.visitsLeft} more ${reward.visitsLeft === 1 ? 'purchase' : 'purchases'}`;
  return line;
};

/** "100 points = Free coffee": the card's one-line promise. */
const firstRewardLine = (reward) => (reward ? `${reward.pointsCost} points = ${reward.title}` : null);

/**
 * What the store is saying right now, for the line a scan shows a returning
 * customer (Wes, 2026-12-08: a regular should see the special, not only their
 * points): the newest live announcement, as { title, message }. `announcements`
 * is rewardService.activeAnnouncements' list (live, newest first).
 */
const currentSpecial = (announcements) => {
  const first = (announcements || []).find((a) => a && String(a.title || '').trim());
  if (!first) return null;
  const cut = (text, max) => {
    const t = String(text || '').trim().replace(/\s+/g, ' ');
    return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}\u2026`;
  };
  return { title: cut(first.title, 60), message: cut(first.message, 140), event: !!first.event };
};

/** "Now at Port Coffee: Pumpkin latte is back": the scan's one line about it (app and clip show it as is). */
const specialLine = (special, storeName) => (special ? `Now at ${storeName || 'this store'}: ${special.title}` : null);

/** "Visit 12": said from the third paid visit on; a first or second visit is greeted, not counted. */
const visitLine = (visits) => (Number(visits) >= 3 ? `Visit ${Number(visits)}` : null);

module.exports = { rewardLadder, firstReward, nextReward, nextRewardLine, firstRewardLine, article, currentSpecial, specialLine, visitLine };
