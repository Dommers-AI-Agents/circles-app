#!/usr/bin/env node
// Runs each AI job on real samples with two models side by side, to check a
// newer model before switching (config/aiModels.js; Wes, 2026-12-05).
//
//   node scripts/try-ai-models.js                    # every job: its model vs the one it replaced
//   node scripts/try-ai-models.js scanMenu <old> <new>  # one job, any two models
//
// Spends real money (a few cents a run). Samples: scripts/ai-model-samples/
// (a menu page photo, a medicine label, a flyer) and rhinomarket.com/menu.
// Nothing is written anywhere.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');

const SAMPLES = path.join(__dirname, 'ai-model-samples');
const image = (name) => ({ mediaType: 'image/jpeg', base64: fs.readFileSync(path.join(SAMPLES, name)).toString('base64') });

/** A fresh copy of the backend's modules with `job` set to `model`. */
function withModel(job, model) {
  const { JOBS } = require('../config/aiModels');
  for (const key of Object.keys(require.cache)) if (key.includes(`${path.sep}backend${path.sep}`) && !key.includes('node_modules')) delete require.cache[key];
  process.env[JOBS[job].env] = model;
  process.env.CATEGORY_LLM_ENABLED = 'true';
  process.env.CIRCLE_ADVISOR_ENABLED = 'true';
  return (mod) => require(mod);
}

const menuSummary = (draft) => {
  const items = draft.sections.flatMap((s) => s.items.map((i) => ({ ...i, section: s.name })));
  const find = (n) => items.find((i) => i.name.toLowerCase().includes(n));
  const checks = { 'Reuben 11.99': find('reuben'), 'Grilled Cheese 6.99': find('grilled cheese'), 'Sun Butter 5.99': find('sun butter'), 'Tofu You 9.49': find('tofu') };
  return {
    sections: draft.sections.length, items: items.length, noPrice: items.filter((i) => !i.price).length,
    checks: Object.fromEntries(Object.entries(checks).map(([k, i]) => [k, i ? (k.endsWith(String(i.price).replace('$', '')) ? 'ok' : `got ${i.price}`) : 'missing'])),
    sectionNames: draft.sections.map((s) => `${s.name} (${s.items.length})`).join(', ')
  };
};

const JOBS = {
  async scanMenu(load) {
    const out = {};
    const reader = load('../services/scan/menuReader');
    const web = await load('../services/scan/menuFromUrl').gather('rhinomarket.com/menu');
    let t = Date.now();
    let r = await reader.read(web.sources, { text: web.text, sourceUrl: web.sourceUrl });
    out.website = { ms: Date.now() - t, usage: r.usage, ...menuSummary(r.draft) };
    t = Date.now();
    r = await reader.read([image('menu-page.jpg')]);
    out.photo = { ms: Date.now() - t, usage: r.usage, ...menuSummary(r.draft) };
    return out;
  },
  async scanMeds(load) {
    const t = Date.now();
    const r = await load('../services/scan/medReader').read([image('med.jpg')]);
    return { ms: Date.now() - t, usage: r.usage, medications: r.draft.medications };
  },
  async scanFlyerWording(load) {
    const t = Date.now();
    const r = await load('../services/scan/flyerReader').readWording([image('flyer.jpg')]);
    return { ms: Date.now() - t, usage: r && r.usage, title: r && r.title, details: r && r.details };
  },
  async categoryClassifier(load) {
    const places = [
      { id: 'a', name: 'Amélie’s French Bakery', address: 'NoDa, Charlotte' },
      { id: 'b', name: 'Freedom Park', address: 'Charlotte NC' },
      { id: 'c', name: 'Snug Harbor', description: 'dive bar with live music' },
      { id: 'd', name: 'Mint Museum Uptown' },
      { id: 'e', name: 'Rhino Market & Deli', description: 'deli and craft beer market' },
      { id: 'f', name: 'Orangetheory Fitness' },
      { id: 'g', name: 'The Ritz-Carlton, Charlotte' },
      { id: 'h', name: 'Paper Skyscraper', description: 'gift and book shop' }
    ];
    const t = Date.now();
    const r = await load('../services/categoryClassifier').classifyPlaces(places);
    return { ms: Date.now() - t, usage: r.usage, results: [...r.byId.values()].map((x) => `${x.id}:${x.category}`).join(' ') };
  },
  async circleAdvisor(load) {
    const circles = [
      { id: 'c1', name: 'Charlotte eats', placesCount: 40, topCategories: ['restaurant'], topCities: ['Charlotte'] },
      { id: 'c2', name: 'CLT restaurants', placesCount: 25, topCategories: ['restaurant'], topCities: ['Charlotte'] },
      { id: 'c3', name: 'Asheville trip 2026', placesCount: 12, topCategories: ['restaurant', 'park'], topCities: ['Asheville'] },
      { id: 'c4', name: 'Coffee', placesCount: 18, topCategories: ['cafe'], topCities: ['Charlotte'] },
      { id: 'c5', name: 'Mom’s favorites', placesCount: 9, topCategories: ['restaurant'] },
      { id: 'c6', name: 'Saved', placesCount: 80, isSystem: true }
    ];
    const t = Date.now();
    const r = await load('../services/circleAdvisor').advise(circles);
    return { ms: Date.now() - t, usage: r.usage, schemes: r.schemes.map((s) => `${s.circleId}:${s.scheme}`).join(' '), merges: r.merges.map((m) => m.circleIds.join('+')).join(' ') };
  }
};

async function main() {
  const [onlyJob, ...models] = process.argv.slice(2);
  const { JOBS: CONFIG, costCents } = require('../config/aiModels');
  for (const job of onlyJob ? [onlyJob] : Object.keys(JOBS)) {
    const compare = models.length ? models : [CONFIG[job].previous, CONFIG[job].model].filter(Boolean);
    for (const model of compare) {
      try {
        const result = await JOBS[job](withModel(job, model));
        const usages = [result.usage, result.website && result.website.usage, result.photo && result.photo.usage].filter(Boolean);
        const cents = usages.reduce((a, u) => a + costCents(u, model), 0);
        console.log(`\n=== ${job} · ${model} · ${cents.toFixed(2)}¢`);
        console.log(JSON.stringify(result, (k, v) => (k === 'usage' ? { in: v.inputTokens || v.input_tokens, out: v.outputTokens || v.output_tokens } : v), 2));
      } catch (e) {
        console.log(`\n=== ${job} · ${model} · FAILED: ${e.message}`);
      }
    }
  }
}

main().then(() => process.exit(0));
