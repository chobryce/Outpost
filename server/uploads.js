import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { randomId, HttpError } from './util.js';

export const UPLOAD_DIR = path.join(config.dataDir, 'uploads');

/** Sniff the real type from magic bytes — never trust Content-Type. */
export function detectImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  return null;
}

export function saveUpload(userId, buf, maxBytes) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw new HttpError(400, 'Empty upload.');
  if (buf.length > maxBytes) throw new HttpError(413, `Image too large (max ${Math.round(maxBytes / 1024)} KB).`);
  const ext = detectImage(buf);
  if (!ext) throw new HttpError(415, 'Only PNG, JPEG or WebP images are allowed.');
  const name = `${userId}-${randomId(9)}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf, { flag: 'wx' });
  return `/uploads/${name}`;
}

/** Delete an upload, but only one that belongs to this user. */
export function deleteUpload(url, userId) {
  const m = /^\/uploads\/([A-Za-z0-9_-]+\.(?:webp|jpg|png))$/.exec(String(url || ''));
  if (!m || !m[1].startsWith(`${userId}-`)) return;
  fs.rm(path.join(UPLOAD_DIR, m[1]), { force: true }, () => {});
}

const AVATAR_HOSTS = new Set(['lh3.googleusercontent.com', 'images.chesscomfiles.com']);

/**
 * Copy a remote avatar (Google / chess.com) into our own storage so we don't hotlink.
 * Strict host allow-list, https only, no redirects, size-capped: no SSRF surface.
 */
export async function importRemoteAvatar(userId, remoteUrl) {
  let u;
  try { u = new URL(remoteUrl); } catch { return ''; }
  if (u.protocol !== 'https:' || !AVATAR_HOSTS.has(u.hostname)) return '';
  if (u.hostname === 'lh3.googleusercontent.com') u.pathname = u.pathname.replace(/=s\d+(-c)?$/, '=s256-c');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(u, { redirect: 'error', signal: ctrl.signal, headers: { 'User-Agent': config.userAgent } });
    if (!res.ok) return '';
    const len = Number(res.headers.get('content-length') || 0);
    if (len > 1024 * 1024) return '';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 1024 * 1024 || !detectImage(buf)) return '';
    return saveUpload(userId, buf, 1024 * 1024);
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}
