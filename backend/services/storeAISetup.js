// backend/services/storeAISetup.js
// "Set it up by chatting" links for a store owner (2026-12-15): Claude or
// ChatGPT opens with the first message ready, and the FavCircles connector
// does the setup. Same message as the app's Logic/StoreAISetupPlan. Pure.

/** "Finders' Coffee" + "Charlotte" → the first message. */
function prompt(storeName, city) {
  const place = city ? ` in ${city}` : '';
  return `I own ${storeName}${place} and I just joined FavCircles. Using the FavCircles connector, look at my store, tell me what's left to set up, and walk me through it one step at a time: my menu, my website, rewards and anything else that would help. Ask me about my store and what I want before you change anything.`;
}

/** { claude, chatgpt } links for an owner intro (services/storeOwnerIntro). */
function links(intro) {
  const text = encodeURIComponent(prompt(intro.storeName || 'my store', intro.city || null));
  return {
    claude: `https://claude.ai/new?q=${text}`,
    chatgpt: `https://chatgpt.com/?q=${text}`
  };
}

module.exports = { prompt, links };
