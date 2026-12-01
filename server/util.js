import crypto from 'node:crypto';

export const randomId = (bytes = 12) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

const B62 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** Short unambiguous id for game URLs. */
export function shortId(len = 8) {
  const bytes = crypto.randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += B62[bytes[i] % 62];
  return s;
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore malformed */ }
  }
  return out;
}

export function safeJson(text, fallback) {
  try { return JSON.parse(text); } catch { return fallback; }
}

export const timingSafeEqualStr = (a, b) => {
  const A = Buffer.from(String(a));
  const B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
};

/**
 * Small fixed-window rate limiter.
 * limiter.hit(key) -> true if allowed.
 */
export function rateLimiter({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, Math.max(windowMs, 10_000)).unref();
  return {
    hit(key) {
      const now = Date.now();
      let e = hits.get(key);
      if (!e || e.reset < now) { e = { n: 0, reset: now + windowMs }; hits.set(key, e); }
      e.n++;
      return e.n <= max;
    },
  };
}

/** Collapse whitespace / strip control chars from user text. */
export function cleanText(s, max) {
  return String(s ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .slice(0, max);
}

/** fetch with timeout + our User-Agent. */
export async function fetchJson(url, { timeout = 8000, headers = {}, ...opts } = {}, userAgent) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { ...opts, headers: { 'User-Agent': userAgent, Accept: 'application/json', ...headers }, signal: ctrl.signal, redirect: 'error' });
    const text = await res.text();
    const data = safeJson(text, null);
    return { ok: res.ok, status: res.status, data, text };
  } finally {
    clearTimeout(timer);
  }
}
