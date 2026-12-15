// backend/config/aiModels.js — every AI model the backend calls, in one place
// (Wes, 2026-12-05: "check updated AI models for capability and price and
// switch to the best option and test that it works correctly").
//
// To move a job to a newer model: change it here, check the provider's
// migration notes for request changes (Claude Haiku 5.5 / Sonnet 5.5 refuse
// `temperature`, Sonnet 5.5 refuses a forced tool_choice), add its price to
// PRICES, then run that job for real (scripts/try-ai-models.js) and compare
// with the old model before deploying. Each job can still be overridden by
// its environment variable without a code change. `previous` is the model
// it replaced (2026-12-05), what scripts/try-ai-models.js compares against.
// __tests__/aiModels.test.js fails if a service names a Claude model anywhere else.

const JOBS = {
  // A store's menu from photos, a PDF or its website → sections and items
  scanMenu: { env: 'SCAN_MENU_MODEL', model: 'claude-haiku-5-5', previous: 'claude-haiku-4-5' },
  // A flyer's title and message, written from what Clairic read
  scanFlyerWording: { env: 'SCAN_FLYER_MODEL', model: 'claude-haiku-5-5', previous: 'claude-haiku-4-5' },
  // Medication labels → draft medications (Meds widget)
  scanMeds: { env: 'SCAN_MED_MODEL', model: 'claude-haiku-5-5', previous: 'claude-haiku-4-5' },
  // Brew Journal: one short original tasting note for a beer whose brewery text is too thin (once per beer)
  beerTastingNote: { env: 'BEER_NOTE_MODEL', model: 'claude-haiku-5-5' },
  // Brew Journal: a beer label photo → draft name/brewery/style/ABV (only when barcode + catalog missed)
  scanBeerLabel: { env: 'SCAN_BEER_MODEL', model: 'claude-haiku-5-5' },
  // A store website's About: the store's story in its own words, from its own site (once per store)
  storeAbout: { env: 'STORE_ABOUT_MODEL', model: 'claude-haiku-5-5' },
  // Reels for You: a new clip's interests, family-friendly, and places it names (once per clip, nightly)
  reelTagger: { env: 'REELS_LLM_MODEL', model: 'claude-haiku-5-5' },
  // Place categories the rules couldn't decide
  categoryClassifier: { env: 'CATEGORY_LLM_MODEL', model: 'claude-haiku-5-5', previous: 'claude-haiku-4-5' },
  // Circle advisor: labels a person's circles and spots overlaps
  circleAdvisor: { env: 'CIRCLE_ADVISOR_MODEL', model: 'claude-sonnet-5-5', previous: 'claude-sonnet-5' },
  // Not Claude, listed so the review covers them too
  scanFields: { env: null, model: '@cf/cloudflare/clairic' },          // hours and flyer fields (Cloudflare)
  coachVoice: { env: 'COACH_VOICE_MODEL', model: 'gemini-2.5-pro-tts' } // FavRun coach voice (Google)
};

/** $ per million tokens [input, output] (Claude API list prices, checked 2026-12-05). */
const PRICES = {
  'claude-opus-5-5': [4, 20],
  'claude-opus-5': [5, 25],
  'claude-sonnet-5-5': [2, 10],
  'claude-sonnet-5': [2, 10],
  // Prompts up to 100K tokens; $0.50 / $2.50 beyond (none of our jobs get near it)
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-haiku-4-5': [1, 5]
};

/** The model a job uses now (its environment variable wins). */
const modelFor = (job) => {
  const entry = JOBS[job];
  if (!entry) throw new Error(`Unknown AI job: ${job}`);
  return (entry.env && process.env[entry.env]) || entry.model;
};

/** What one call cost, in cents. An unknown model is priced as Opus 5 (the dearest listed). */
const costCents = (usage, model) => {
  if (!usage) return 0;
  const [inRate, outRate] = PRICES[model] || PRICES['claude-opus-5'];
  return ((usage.input_tokens || usage.inputTokens || 0) * inRate + (usage.output_tokens || usage.outputTokens || 0) * outRate) / 1e6 * 100;
};

module.exports = { JOBS, PRICES, modelFor, costCents };
