import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { config, ROOT } from './config.js';
import { all } from './db.js';
import { safeJson } from './util.js';
import { authRouter } from './auth/index.js';
import { apiRouter } from './api.js';
import { Hub } from './games.js';
import { syncOwners, getUserById } from './users.js';
import { attachWebSocket } from './ws.js';
import { UPLOAD_DIR } from './uploads.js';
import { themeImages } from '../public/js/shared/themes.js';
import { makePortPublic } from './codespace.js';

const PUBLIC = path.join(ROOT, 'public');
const NODE_MODULES = path.join(ROOT, 'node_modules');

// index.html carries an inline import map; allow exactly that script via its hash.
// Link previews (Discord, iMessage, X…) need absolute addresses, so fill in this server's own.
const indexHtml = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')
  .replace('<meta property="og:url" content="/">', `<meta property="og:url" content="${config.publicUrl}/">`)
  .replace('<meta property="og:image" content="og.jpg">', `<meta property="og:image" content="${config.publicUrl}/og.jpg">`);
const inlineHashes = [...indexHtml.matchAll(/<script type="importmap">([\s\S]*?)<\/script>/g)]
  .map((m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);

const wsOrigin = config.origin.replace(/^http/, 'ws');
const CSP = [
  "default-src 'self'",
  `script-src 'self' ${inlineHashes.join(' ')}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self' ${wsOrigin}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (config.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
});

const hub = new Hub();
const owners = syncOwners();

app.get('/healthz', (req, res) => res.json({ ok: true, ...hub.stats() }));
app.use('/auth', authRouter());
app.use('/api', apiRouter(hub));

// Static assets. Three.js and chess.js are served straight from node_modules (no build step).
const staticOpts = { index: false, fallthrough: true, maxAge: '1h' };
app.use('/vendor/three/build', express.static(path.join(NODE_MODULES, 'three/build'), { ...staticOpts, maxAge: '7d' }));
app.use('/vendor/three/examples/jsm', express.static(path.join(NODE_MODULES, 'three/examples/jsm'), { ...staticOpts, maxAge: '7d' }));
app.use('/vendor/chess.js', express.static(path.join(NODE_MODULES, 'chess.js/dist/esm'), { ...staticOpts, maxAge: '7d' }));
app.use('/uploads', express.static(UPLOAD_DIR, {
  ...staticOpts,
  maxAge: '30d',
  immutable: true,
  setHeaders: (res) => res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox"),
}));
// The site's own files: browsers re-check them on every visit (a quick 304 when unchanged), so an
// update shows up on a normal refresh instead of up to an hour later.
app.use(express.static(PUBLIC, { ...staticOpts, maxAge: 0 }));

app.get(['/', '/index.html'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(indexHtml);
});
app.use((req, res) => res.status(404).type('text').send('Not found'));

const server = http.createServer(app);
attachWebSocket(server, hub);

// Remove uploads nobody references any more (e.g. board images that were uploaded but never saved).
function gcUploads() {
  const referenced = new Set();
  for (const row of all('SELECT avatar, settings FROM users')) {
    if (row.avatar) referenced.add(path.basename(row.avatar));
    for (const u of themeImages(safeJson(row.settings, {}).theme)) referenced.add(path.basename(u));
  }
  const cutoff = Date.now() - 24 * 3600_000;
  for (const f of fs.readdirSync(UPLOAD_DIR)) {
    if (referenced.has(f)) continue;
    const p = path.join(UPLOAD_DIR, f);
    try { if (fs.statSync(p).mtimeMs < cutoff) fs.rmSync(p); } catch { /* ignore */ }
  }
}
gcUploads();
setInterval(gcUploads, 6 * 3600_000).unref();

server.listen(config.port, config.host, () => {
  const p = config.providers;
  console.log(`${config.siteName} listening on ${config.publicUrl}`);
  const ownerNames = owners.map((id) => getUserById(id)?.username).filter(Boolean);
  const ownerConfigured = config.ownerEmails.length || config.ownerDevNames.length || config.ownerUserIds.length;
  console.log(`  owner: ${ownerNames.length ? ownerNames.join(', ') : ownerConfigured ? 'nobody yet (sign in with the Google account in OWNER_EMAILS)' : 'not set (add OWNER_EMAILS to .env)'}`);
  console.log(`  sign-in: Google ${p.google ? 'on' : 'off'} · Lichess ${p.lichess ? 'on' : 'off'} · Chess.com ${p.chesscom ? 'on' : 'off (needs CHESSCOM_CLIENT_ID)'}${p.dev ? ' · DEV LOGIN ON' : ''}`);
  makePortPublic(config.port);
});

const shutdown = () => { server.close(); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
