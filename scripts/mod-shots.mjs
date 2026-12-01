// Screenshot the ranks, titles, moderation panel and appeals in headless Chrome.
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 3956;
const BASE = `http://localhost:${PORT}`;
const OUT = process.argv[2] || '/tmp/modshots';
fs.mkdirSync(OUT, { recursive: true });
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'outpost-mod-'));
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DEV_LOGIN: '1', PUBLIC_URL: BASE, OWNER_DEV_NAMES: 'bryce' }, stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((r) => server.stdout.on('data', (d) => { process.stdout.write(d); if (String(d).includes('sign-in')) r(); }));

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--hide-scrollbars'],
});
const W = +(process.env.W || 1440), H = +(process.env.H || 900);
async function newPage(label) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (['error', 'warn'].includes(m.type()) && !/GPU stall|ReadPixels|Failed to load resource/.test(m.text())) console.log(`[${label}:${m.type()}]`, m.text().slice(0, 300)); });
  page.on('pageerror', (e) => console.log(`[${label}:pageerror]`, e.message));
  return page;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (page, name, clip) => { await page.screenshot({ path: `${OUT}/${name}.png`, clip }); console.log('shot', name); };
const login = async (page, name) => {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.evaluate(async (n) => { await fetch('/api/auth/dev', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: n }) }); }, name);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForSelector('.me-button', { timeout: 120000 });
};
const apiCall = (page, path, body) => page.evaluate(async (p, b) => {
  const r = await fetch(p, { method: b ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, data: await r.json() };
}, path, body);

try {
  // Extra players without a browser (keeps the slow software renderer to two tabs).
  const node = {};
  for (const n of ['troll', 'carl']) {
    const r = await fetch(`${BASE}/api/auth/dev`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify({ username: n }) });
    node[n] = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  }
  const as = (n, path, body) => fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: node[n] }, body: JSON.stringify(body) }).then((r) => r.status);

  const o = await newPage('bryce');
  await login(o, 'bryce');
  await o.evaluate(() => document.querySelector('.modal .btn-primary')?.click());
  console.log(await apiCall(o, '/api/mod/users/bryce/edit', { ratings: { blitz: 2700 }, title: 'GM', role: 'cool' }).then((r) => r.status));
  await fetch(`${BASE}/api/auth/dev`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify({ username: 'magnus' }) });
  console.log(await apiCall(o, '/api/mod/users/magnus/edit', { role: 'admin', title: 'IM', ratings: { blitz: 2450 } }).then((r) => r.status));
  console.log(await apiCall(o, '/api/mod/users/troll/edit', { role: 'media', title: 'GOAT' }).then((r) => r.status));
  console.log('reports', await as('carl', '/api/reports/troll', { category: 'abuse', details: 'Called me trash after every move in our blitz game.' }),
    await as('troll', '/api/reports/bryce', { category: 'other', details: 'The owner has too many badges, this is unfair.' }));

  const a = await newPage('magnus');
  await login(a, 'magnus');
  await a.evaluate(() => document.querySelector('.modal .btn-primary')?.click());
  console.log('both signed in');

  // Admin looks at the owner's profile: protected shield, no tools.
  await a.evaluate(() => { location.hash = '#/@/bryce'; });
  await a.waitForSelector('.owner-shield', { timeout: 120000 });
  await wait(2500);
  await shot(a, '20-owner-profile-as-admin');

  // Admin's staff page: the report about troll (the one about the owner is hidden from admins).
  await a.evaluate(() => { location.hash = '#/staff'; });
  await a.waitForSelector('.appeal-card', { timeout: 120000 });
  await wait(1500);
  await shot(a, '21-staff-reports-admin');
  await a.evaluate(() => [...document.querySelectorAll('.btn')].find((b) => b.textContent === 'Close report').click());
  await wait(1500);

  // Ban troll, then unban from the profile with a reason.
  console.log('ban', (await apiCall(a, '/api/mod/users/troll/ban', { minutes: 1440, category: 'abuse', reason: 'insults' })).status);
  await a.evaluate(() => { location.hash = '#/@/troll'; });
  await a.waitForSelector('.ban-banner', { timeout: 120000 });
  await wait(1500);
  await a.evaluate(() => [...document.querySelectorAll('.btn')].find((b) => b.textContent === 'Unban…').click());
  await a.waitForSelector('.modal select');
  await a.evaluate(() => {
    const m = [...document.querySelectorAll('.modal')].pop();
    const sel = m.querySelector('select'); sel.value = 'evidence'; sel.dispatchEvent(new Event('change'));
    m.querySelector('input').value = 'The screenshots turned out to be edited.';
  });
  await wait(600);
  await shot(a, '22-unban-dialog');
  await a.evaluate(() => [...document.querySelectorAll('.modal')].pop().querySelector('.btn-primary').click());
  await wait(1500);

  // Admin messages the owner; owner sees the Inbox and their own staff page.
  console.log('msg', (await apiCall(a, '/api/staff/message-owner', { text: 'Heads up: troll was unbanned, the evidence was fake.' })).status);
  await wait(1200);
  await shot(o, '23-owner-notice-toast');
  await o.evaluate(() => { location.hash = '#/inbox'; });
  await o.waitForSelector('.notice', { timeout: 120000 });
  await wait(1500);
  await shot(o, '24-owner-inbox');
  await o.evaluate(() => { location.hash = '#/staff/reports'; });
  await o.waitForSelector('.appeal-card', { timeout: 120000 });
  await wait(1500);
  await shot(o, '25-owner-staff-reports');
} catch (e) {
  console.error('FAILED', e);
} finally {
  await browser.close();
  server.kill();
  fs.rmSync(DATA, { recursive: true, force: true });
}
