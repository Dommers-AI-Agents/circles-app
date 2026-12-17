// backend/services/storeAISetup.js
// "Set it up by chatting" links for a store owner (2026-12-15): Claude or
// ChatGPT opens with the first message ready, and the FavCircles connector
// does the setup. Same message as the app's Logic/StoreAISetupPlan. Pure.

/**
 * What a store calls what it sells, for the pitch (2026-12-17: a clothing
 * store has products, not a menu). The app's rule (venueStorefront
 * offeringsLabel), except a store we can't place says "menu or products".
 */
function offeringsWord(category) {
  switch (String(category || '').toLowerCase()) {
    case 'restaurant': case 'cafe': case 'bar': return 'menu';
    case 'hotel': return 'rooms';
    case 'retail': return 'products';
    case 'service': case 'healthcare': case 'fitness': case 'education': case 'finance': return 'services';
    default: return 'menu or products';
  }
}

/** "Finders' Coffee" + "Charlotte" + "menu" → the first message. */
function prompt(storeName, city, offerings = 'menu') {
  const place = city ? ` in ${city}` : '';
  return `I own ${storeName}${place} and I just joined FavCircles. Using the FavCircles connector, look at my store, tell me what's left to set up, and walk me through it one step at a time: my ${offerings}, my website, rewards and anything else that would help. Ask me about my store and what I want before you change anything.`;
}

/** No store yet (the coaster): find it and claim it first. */
const FIND_STORE_PROMPT = 'I run a local store and I want it on FavCircles. Using the FavCircles connector, help me find my store and claim it, then walk me through setting it up one step at a time. Ask me about my store and what I want before you change anything.';

/** { claude, chatgpt, grok } links for an owner intro (services/storeOwnerIntro). */
function links(intro) {
  const text = encodeURIComponent(intro.findStore ? FIND_STORE_PROMPT : prompt(intro.storeName || 'my store', intro.city || null, intro.offerings || 'menu'));
  return {
    claude: `https://claude.ai/new?q=${text}`,
    chatgpt: `https://chatgpt.com/?q=${text}`,
    grok: `https://grok.com/?q=${text}`
  };
}

module.exports = { prompt, links, offeringsWord };
