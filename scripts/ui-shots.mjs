// Drive the real UI in headless Chrome: login page, lobby, a live game between two browsers.
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 3955;
const BASE = `http://localhost:${PORT}`;
const OUT = process.argv[2] || '/tmp/shots';
fs.mkdirSync(OUT, { recursive: true });
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'outpost-ui-'));
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DEV_LOGIN: '1', PUBLIC_URL: BASE }, stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((r) => server.stdout.on('data', (d) => String(d).includes('listening') && r()));

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--hide-scrollbars'],
});
const W = +(process.env.W || 1440), H = +(process.env.H || 900);
async function newPage(label) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (['error', 'warn'].includes(m.type()) && !/GPU stall|THREE.Clock|ReadPixels/.test(m.text())) console.log(`[${label}:${m.type()}]`, m.text().slice(0, 300)); });
  page.on('pageerror', (e) => console.log(`[${label}:pageerror]`, e.message));
  return page;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (page, name) => { await page.screenshot({ path: `${OUT}/${name}.png` }); console.log('shot', name); };

try {
  const a = await newPage('alice');
  await a.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await wait(5000);
  await shot(a, '01-login');

  const login = async (page, name) => {
    await page.evaluate(async (n) => { await fetch('/api/auth/dev', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: n }) }); }, name);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
  };
  await login(a, 'alice');
  await a.evaluate(() => { location.hash = '#/welcome'; });
  await a.waitForSelector('.modal .btn-primary', { timeout: 120000 });
  await wait(3000);
  await shot(a, '02-welcome');
  await a.evaluate(() => [...document.querySelectorAll('.modal .btn-primary')].pop()?.click());
  await wait(4000);
  await shot(a, '03-lobby');

  const b = await newPage('bob');
  await b.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await login(b, 'bob');
  await b.waitForSelector('.tc[data-tc="5+0"]', { timeout: 120000 });
  await wait(1500);

  // both click 5+0
  for (const p of [a, b]) await p.evaluate(() => document.querySelector('.tc[data-tc="5+0"]').click());
  await a.waitForSelector('.plate.bottom', { timeout: 120000 });
  await b.waitForSelector('.plate.bottom', { timeout: 120000 });

  // find who is white and play a few moves via the stage's callback
  const color = async (p) => p.evaluate(() => document.querySelector('.plate.bottom')?.dataset.color);
  const ca = await color(a);
  const [W_, B_] = ca === 'w' ? [a, b] : [b, a];
  const mv = async (p, from, to) => { await p.evaluate((f, t) => window.__app.stage.opts.onUserMove(f, t, { premove: false, dragged: false }), from, to); await wait(400); };
  await mv(W_, 'e2', 'e4'); await mv(B_, 'e7', 'e5');
  await shot(a, '04-game-start'); await mv(W_, 'g1', 'f3'); await mv(B_, 'b8', 'c6');
  await mv(W_, 'f1', 'c4'); await mv(B_, 'g8', 'f6'); await mv(W_, 'f3', 'g5'); await mv(B_, 'd7', 'd5'); await mv(W_, 'e4', 'd5');
  // chat
  await B_.evaluate(() => { const i = document.querySelector('.chat-form input'); i.value = 'gl hf!'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); });
  await wait(1500);
  await shot(W_, '05-game-white');
  await shot(B_, '06-game-black');
  // select a piece to show dests
  await W_.evaluate(() => { window.__app.stage._select('d1'); });
  await wait(800);
  await shot(W_, '07-select');
  // black resigns
  await B_.evaluate(() => { window.__app.socket.send({ t: 'resign', gameId: window.__app.view.gameId }); });
  await wait(3000);
  await shot(W_, '08-end-modal');
  await W_.evaluate(() => document.querySelector('.modal-actions .btn:last-child')?.click());
  await wait(800);

  await W_.evaluate(() => { location.hash = '#/@/alice'; });
  await wait(4500);
  await shot(W_, '09-profile');
  await W_.evaluate(() => { location.hash = '#/settings/board'; });
  await wait(4500);
  await shot(W_, '10-settings-board');
  await W_.evaluate(() => [...document.querySelectorAll('.preset')].find((p) => /Cherry/.test(p.textContent))?.click());
  await wait(4000);
  await shot(W_, '11-settings-cherry');
  await W_.evaluate(() => { location.hash = '#/settings/connections'; });
  await wait(3000);
  await shot(W_, '12-settings-connections');
  await W_.evaluate(() => { location.hash = '#/settings/security'; });
  await wait(3000);
  await shot(W_, '13-settings-security');
} catch (e) {
  console.error('FAILED', e);
} finally {
  await browser.close();
  server.kill();
}
