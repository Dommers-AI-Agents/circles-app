// backend/services/reels/reelTagger.js — Claude reads each NEW clip's title,
// description and tags once, at the nightly import (Reels for You,
// 2026-12-15): which interests it fits, whether it's family-friendly, and
// any real places it names. Pennies a night, nothing per viewer. Same call
// shape as services/categoryClassifier.js (direct fetch, forced tool).
// Off (or failing), a clip keeps the interest it was searched for and counts
// as not family-friendly; nothing else is guessed.
const flags = require('../../config/flags');
const { INTEREST_IDS } = require('../../config/reelInterests');

const API_URL = 'https://api.anthropic.com/v1/messages';
const { modelFor, costCents } = require('../../config/aiModels');

const TOOL = {
  name: 'tag_clips',
  description: 'Tag each short video, in the same order as the input.',
  input_schema: {
    type: 'object',
    properties: {
      results: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'The video id, copied verbatim' },
            interests: { type: 'array', items: { type: 'string', enum: [...INTEREST_IDS] }, description: '1 to 3 that truly fit' },
            familySafe: { type: 'boolean', description: 'Fine for a 10-year-old: no swearing, sexual content, gore or drinking games' },
            english: { type: 'boolean', description: 'The title and spoken/written content are in English' },
            aboutCity: { type: ['string', 'null'], description: 'The one place the video is clearly about or filmed in: the city as "City, ST" for the US or "City, Country" elsewhere, or just the region or country ("Japan", "India") when no single city is clear; null if it is not about any particular place. A person or thing named after a place does not count.' },
            places: {
              type: 'array',
              description: 'Real, named businesses or venues the video is about (not cities, not brands sold everywhere)',
              items: { type: 'object', properties: { name: { type: 'string' }, city: { type: 'string' } }, required: ['name'] }
            }
          },
          required: ['id', 'interests', 'familySafe', 'english', 'aboutCity', 'places']
        }
      }
    },
    required: ['results']
  }
};

const SYSTEM = 'You tag short videos for a feed people browse by interest. ' +
  'Use only the title, description and tags given. Pick 1 to 3 interests from the list that truly fit; ' +
  '"local" means the video is about things to do or eat in a specific city. ' +
  'Searches mention a city, but many results are not about it (a person named Charlotte, a dessert called a charlotte, another city): ' +
  'say which city a video is really about only when the title or description makes it clear. ' +
  'Name a place only when the video is clearly about that specific business or venue.';

const isEnabled = () => flags.reelsTagging();

/** clips: [{videoId, title, description, tags}] → { byId: Map(id → {interests, familySafe, places}), costCents } */
async function tagClips(clips, { batchSize = 25, fetchImpl = fetch, untilMs = Infinity, clock = Date.now } = {}) {
  const byId = new Map();
  let cents = 0;
  if (!isEnabled() || clips.length === 0) return { byId, costCents: 0, enabled: isEnabled() };
  const model = modelFor('reelTagger');
  let stoppedEarly = false;
  for (let i = 0; i < clips.length; i += batchSize) {
    // Out of time: what's tagged so far is kept, the rest waits for another night
    if (clock() >= untilMs) { stoppedEarly = true; break; }
    const batch = clips.slice(i, i + batchSize).map((c) => ({
      id: c.videoId, title: c.title, description: String(c.description || '').slice(0, 400), tags: (c.tags || []).slice(0, 10)
    }));
    try {
      const res = await fetchImpl(API_URL, {
        method: 'POST',
        headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model, max_tokens: 4096, system: SYSTEM,
          tools: [TOOL], tool_choice: { type: 'tool', name: 'tag_clips' },
          messages: [{ role: 'user', content: JSON.stringify(batch) }]
        })
      });
      if (!res.ok) throw new Error(`Anthropic ${res.status}`);
      const data = await res.json();
      cents += costCents(data.usage, model);
      const use = (data.content || []).find((c) => c.type === 'tool_use');
      for (const r of (use && use.input && use.input.results) || []) {
        byId.set(r.id, {
          interests: (r.interests || []).filter((x) => INTEREST_IDS.includes(x)).slice(0, 3),
          familySafe: r.familySafe === true,
          english: r.english !== false,
          aboutCity: typeof r.aboutCity === 'string' && r.aboutCity.trim() ? r.aboutCity.trim().slice(0, 60) : null,
          places: (r.places || []).filter((p) => p && p.name).slice(0, 3)
            .map((p) => ({ name: String(p.name).slice(0, 80), city: p.city ? String(p.city).slice(0, 60) : null }))
        });
      }
    } catch (error) {
      // A failed batch keeps the fallback tags; the next run won't retry it
      console.warn(`⚠️ [reels] tagging batch failed: ${error.message}`);
    }
  }
  return { byId, costCents: Math.round(cents * 100) / 100, enabled: true, stoppedEarly };
}

module.exports = { tagClips, isEnabled, TOOL };
