// backend/services/storeOwnerGoals.js
// What a store owner said matters most to them, picked in the App Clip after
// their store setup code made the store theirs (Wes, 2026-12-12: "have them
// select a few things that are important to them like 'know my top
// customers', 'bring in more customers', 'keep existing customers',
// 'regulars - word of mouth'"). Kept on the store (stickerVenues.ownerGoals);
// the app's owner tour marks the steps that serve them. Pure.

const OWNER_GOALS = [
  { id: 'topCustomers', title: 'Know my top customers' },
  { id: 'newCustomers', title: 'Bring in new customers' },
  { id: 'keepCustomers', title: 'Keep the customers I have' },
  { id: 'wordOfMouth', title: 'Regulars & word of mouth' }
];
const IDS = new Set(OWNER_GOALS.map((g) => g.id));

/** Known ids only, once each, in the list's order. */
function cleanGoals(input) {
  const wanted = new Set((Array.isArray(input) ? input : []).map(String));
  return OWNER_GOALS.map((g) => g.id).filter((id) => wanted.has(id) && IDS.has(id));
}

module.exports = { OWNER_GOALS, cleanGoals };
