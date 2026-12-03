// buddy.js <url> <out.webm> — films what the fishing buddy sees when he taps
// the shared link without the app: the circle's web page on an iPhone-sized
// browser, held, then scrolled through the spots.
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');

(async () => {
  const [url, out] = process.argv.slice(2);
  const dir = path.dirname(out);
  const browser = await chromium.launch();
  const context = await browser.newContext({
    ...devices['iPhone 15 Pro Max'],
    recordVideo: { dir, size: { width: 430, height: 932 } }
  });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(3500);
  for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(450); }
  await page.waitForTimeout(3000);
  const video = page.video();
  await context.close();
  fs.renameSync(await video.path(), out);
  await browser.close();
})();
