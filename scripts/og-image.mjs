// Render the 1200x630 link-preview image (public/og.jpg) from the homepage: the glass wordmark over
// the board, without the panels. Needs Chrome: node scripts/og-image.mjs [out.jpg]
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const PORT = 3962, BASE = `http://localhost:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'outpost-og-'));
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], { env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, PUBLIC_URL: BASE }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => server.stdout.on('data', (d) => { if (String(d).includes('sign-in')) r(); }));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--hide-scrollbars'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 630, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.goto(BASE + '/#/home', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForSelector('.home-wordmark', { timeout: 120000 });
  await page.addStyleTag({ content: `#topbar, #panel, .home-line { display: none !important; }
    .home-hero { left: 60px !important; bottom: 46px !important; animation: none !important; }
    .home-hero::before { display: none !important; }
    .home-wordmark { font-size: 132px !important; }` });
  await page.evaluate(async () => {
    const { app } = await import('/js/app.js');
    app.panel.replaceChildren();
    app.layout();
    app.stage.setInset({ right: 0, top: 0, bottom: 0 });
    app.stage.wordmark?.layout();
  });
  await page.waitForSelector('.home-wordmark.is-glass', { timeout: 120000 });
  await wait(8000);
  await page.evaluate(async () => { const { app } = await import('/js/app.js'); app.stage.wordmark?.layout(); app.stage._dirty = true; });
  await wait(4000);
  await page.screenshot({ path: process.argv[2] || 'public/og.jpg', type: 'jpeg', quality: 86 });
  console.log('og done');
} finally { await browser.close(); server.kill(); }
