// backend/services/beer/beerLabelReader.js — Brew Journal "Photo of the label"
// (Wes, 2026-12-07). Only used after the barcode and our catalog both missed.
// The label photo → a DRAFT {name, brewery, style, abv} the person confirms;
// the photo isn't kept. Counts against the per-person 'aiScan' budget (25 a
// day across every paid scan). scanUsage gets token counts only.
const { getFirestore } = require('../../config/firebase');
const { ServiceError } = require('../../utils/serviceError');
const { clean } = require('../../utils/text');
const aiModels = require('../../config/aiModels');
const dailyBudget = require('../dailyBudget');
const images = require('../scan/images');

const API_URL = 'https://api.anthropic.com/v1/messages';
const JOB = 'scanBeerLabel';
const TIMEOUT_MS = 30000;

const SYSTEM = `You read photos of beer, cider and seltzer cans, bottles and tap handles and copy what is printed into the beer tool.
- name: the beer's own name as printed, e.g. "Hazy Little Thing". Not the brewery, not the style.
- brewery: the brewery or brand as printed, e.g. "Sierra Nevada Brewing Co.".
- style: the style if printed, e.g. "IPA", "Hazy IPA", "Imperial Stout", "Pilsner". Empty if not shown.
- abv: the alcohol percentage as a number if printed (e.g. 6.7). Omit if not shown. Never guess.
- unsure: true when the photo is blurry, cut off, or you guessed at any field.
- If the photo shows no beer label, leave name empty.`;

const TOOL = {
  name: 'beer',
  description: 'What the label says.',
  input_schema: {
    type: 'object',
    properties: {
      name: { type: 'string' },
      brewery: { type: 'string' },
      style: { type: 'string' },
      abv: { type: 'number' },
      unsure: { type: 'boolean' }
    },
    required: ['name']
  }
};

/** The model's tool input → a clean draft. Pure. */
function toDraft(input) {
  const abv = Number(input && input.abv);
  return {
    name: clean(input && input.name, 80) || null,
    brewery: clean(input && input.brewery, 80) || null,
    style: clean(input && input.style, 60) || null,
    abv: Number.isFinite(abv) && abv > 0 && abv < 70 ? Math.round(abv * 10) / 10 : null,
    unsure: !!(input && input.unsure)
  };
}

async function read(prepared, { fetchImpl = fetch } = {}) {
  if (!process.env.ANTHROPIC_API_KEY) throw new ServiceError(503, 'scan_unavailable', 'Label reading isn’t available right now. You can type it in.');
  const model = aiModels.modelFor(JOB);
  let res;
  try {
    res = await fetchImpl(API_URL, {
      method: 'POST',
      headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model, max_tokens: 400, system: SYSTEM,
        tools: [TOOL], tool_choice: { type: 'tool', name: TOOL.name },
        messages: [{ role: 'user', content: [
          ...prepared.map((img) => ({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.base64 } })),
          { type: 'text', text: 'Copy this beer label into the beer tool.' }
        ] }]
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch {
    throw new ServiceError(503, 'scan_unavailable', 'Reading the label took too long. Try again, or type it in.');
  }
  if (!res.ok) throw new ServiceError(503, 'scan_unavailable', 'Label reading isn’t available right now. You can type it in.');
  const data = await res.json();
  if (data.stop_reason === 'refusal') throw new ServiceError(422, 'scan_declined', 'We couldn’t read that one. Try again, or type it in.');
  const tool = (data.content || []).find((c) => c.type === 'tool_use');
  return { draft: toDraft(tool && tool.input), usage: { model, inputTokens: (data.usage && data.usage.input_tokens) || 0, outputTokens: (data.usage && data.usage.output_tokens) || 0 } };
}

async function scan({ images: raw, userId, db = getFirestore(), fetchImpl = fetch }) {
  const prepared = await images.prepare(raw);
  const personal = await dailyBudget.consume('aiScan', userId);
  if (!personal.allowed) throw new ServiceError(429, 'scan_limit', `That’s ${personal.limit} scans for you today. Try again tomorrow, or type it in.`);
  const { draft, usage } = await read(prepared, { fetchImpl });
  db.collection('scanUsage').add({ userId, kind: 'beerLabel', images: prepared.length, ...usage, at: new Date().toISOString() }).catch(() => {});
  if (!draft.name) throw new ServiceError(422, 'no_label', 'We couldn’t find a beer label in that photo. Try again closer, or type it in.');
  return { draft };
}

module.exports = { scan, toDraft, SYSTEM, TOOL };
