// Headless Chrome screenshot helper: node test/shot.mjs <url> <out.png> [w] [h] [waitMs] [script]
import puppeteer from 'puppeteer-core';
const [url, out, w = '1400', h = '900', wait = '3000', script = ''] = process.argv.slice(2);
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--hide-scrollbars'],
});
const page = await browser.newPage();
await page.setViewport({ width: +w, height: +h, deviceScaleFactor: 1 });
page.on('console', (m) => { if (['error', 'warn'].includes(m.type()) || process.env.VERBOSE) console.log(`[console.${m.type()}]`, m.text().slice(0, 400)); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('requestfailed', (r) => console.log('[requestfailed]', r.url(), r.failure()?.errorText));
await page.goto(url, { waitUntil: 'load', timeout: 60000 });
if (script) await page.evaluate(script);
await new Promise((r) => setTimeout(r, +wait));
await page.screenshot({ path: out });
await browser.close();
console.log('saved', out);
