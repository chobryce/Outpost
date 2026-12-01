// Sessions + "Sign in with Google / Lichess / Chess.com" (OAuth 2.0 authorization code + PKCE).
// We never see a password: users authenticate (incl. their own 2FA) on the provider's site.
import crypto from 'node:crypto';
import express from 'express';
import { config } from '../config.js';
import { get, run } from '../db.js';
import { randomId, sha256, parseCookies, HttpError, fetchJson, rateLimiter } from '../util.js';
import { getUserById, findIdentity, createUser, linkIdentity, updateSettings, setAvatar, touch, isBanned, syncOwners } from '../users.js';
import { importRemoteAvatar } from '../uploads.js';
import { chesscomProfile, chesscomRatings } from '../importers.js';
import { mapLichessPrefs } from '../../public/js/shared/themes.js';
import { sanitizeGameplay } from '../../public/js/shared/constants.js';
import { createAppealPass } from '../appeals.js';

const SESSION_COOKIE = 'op_sid';
const OAUTH_COOKIE = 'op_oauth';
const SESSION_TTL = 30 * 24 * 3600_000;
const MFA_PENDING_TTL = 10 * 60_000;

// ---- cookies & sessions -----------------------------------------------------------------------

function cookie(name, value, { maxAge, path = '/' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, 'HttpOnly', 'SameSite=Lax'];
  if (config.secureCookies) parts.push('Secure');
  if (maxAge != null) parts.push(`Max-Age=${Math.floor(maxAge / 1000)}`);
  return parts.join('; ');
}

function appendCookie(res, c) {
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', prev ? [].concat(prev, c) : c);
}

export function createSession(res, userId, { mfaOk = true, provider = '', userAgent = '' } = {}) {
  const token = randomId(32);
  const now = Date.now();
  run(
    'INSERT INTO sessions (id, user_id, mfa_ok, provider, user_agent, created_at, last_used, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    sha256(token), userId, mfaOk ? 1 : 0, provider, String(userAgent || '').slice(0, 200), now, now, now + (mfaOk ? SESSION_TTL : MFA_PENDING_TTL),
  );
  appendCookie(res, cookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL }));
}

/** Session lookup by raw headers (used for both HTTP and WebSocket upgrades). Only a hash of the token is stored. */
export function sessionFromHeaders(headers) {
  const token = parseCookies(headers.cookie)[SESSION_COOKIE];
  if (!token || token.length > 100) return null;
  const s = get('SELECT * FROM sessions WHERE id = ?', sha256(token));
  if (!s || s.expires_at < Date.now()) return null;
  const user = getUserById(s.user_id);
  if (!user || isBanned(user)) return null;
  if (Date.now() - s.last_used > 60_000) {
    run('UPDATE sessions SET last_used = ? WHERE id = ?', Date.now(), s.id);
    touch(user.id);
  }
  return { session: s, user };
}

export function auth(req) {
  if (req._auth === undefined) req._auth = sessionFromHeaders(req.headers);
  return req._auth;
}

export function requireUser(req) {
  const a = auth(req);
  if (!a) throw new HttpError(401, 'Please sign in.');
  if (!a.session.mfa_ok) throw new HttpError(401, 'Two-factor verification required.');
  return a.user;
}

export function completeMfa(sessionId) {
  run('UPDATE sessions SET mfa_ok = 1, expires_at = ? WHERE id = ?', Date.now() + SESSION_TTL, sessionId);
}

export function destroySession(req, res) {
  const a = auth(req);
  if (a) run('DELETE FROM sessions WHERE id = ?', a.session.id);
  appendCookie(res, cookie(SESSION_COOKIE, '', { maxAge: 0 }));
}

/** Sign a user in (new session token every time — no session fixation). Returns where to send them. */
export function signIn(req, res, user, provider, isNew = false) {
  const old = auth(req);
  if (old) run('DELETE FROM sessions WHERE id = ?', old.session.id);
  createSession(res, user.id, { mfaOk: !user.totp_enabled, provider, userAgent: req.headers['user-agent'] });
  if (user.totp_enabled) return '/#/2fa';
  return isNew ? '/#/welcome' : '/#/';
}

// ---- OAuth helpers ------------------------------------------------------------------------------

const pending = new Map(); // state -> flow
setInterval(() => {
  const cutoff = Date.now() - 600_000;
  for (const [k, v] of pending) if (v.created < cutoff) pending.delete(k);
}, 60_000).unref();

const redirectUri = (p) => `${config.publicUrl}/auth/${p}/callback`;

function decodeJwtPayload(jwt) {
  const part = String(jwt || '').split('.')[1];
  if (!part) throw new Error('Missing id_token');
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

/**
 * The ID token arrives directly from the provider's token endpoint over TLS (code flow),
 * which OIDC Core §3.1.3.7 accepts in place of signature validation. We still check
 * issuer, audience, expiry and nonce.
 */
function checkIdToken(c, { issuers, aud, nonce }) {
  if (!issuers.includes(c.iss)) throw new Error(`Unexpected issuer ${c.iss}`);
  const auds = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!auds.includes(aud)) throw new Error('Token audience mismatch');
  if (!c.exp || c.exp * 1000 < Date.now() - 60_000) throw new Error('Token expired');
  if (nonce && c.nonce !== nonce) throw new Error('Nonce mismatch');
  if (!c.sub) throw new Error('Token has no subject');
}

async function postForm(url, params) {
  const r = await fetchJson(url, {
    method: 'POST',
    body: new URLSearchParams(params),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  }, config.userAgent);
  if (!r.ok || !r.data) throw new Error(`Token endpoint ${r.status}: ${r.data?.error_description || r.data?.error || r.text?.slice(0, 120)}`);
  return r.data;
}

let chesscomMeta = null;
async function chesscomEndpoints() {
  if (chesscomMeta) return chesscomMeta;
  const iss = config.chesscom.issuer;
  const fallback = { issuer: iss, authorization_endpoint: `${iss}/authorize`, token_endpoint: `${iss}/token`, revocation_endpoint: `${iss}/revoke` };
  try {
    const r = await fetchJson(`${iss}/.well-known/openid-configuration`, {}, config.userAgent);
    chesscomMeta = r.ok && r.data?.authorization_endpoint ? r.data : fallback;
  } catch {
    chesscomMeta = fallback;
  }
  return chesscomMeta;
}

const PROVIDERS = {
  google: {
    label: 'Google',
    async authorizeUrl(f) {
      const q = new URLSearchParams({
        client_id: config.google.clientId, redirect_uri: redirectUri('google'), response_type: 'code',
        scope: 'openid email profile', state: f.state, nonce: f.nonce,
        code_challenge: f.challenge, code_challenge_method: 'S256', prompt: 'select_account',
      });
      return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
    },
    async profile(code, f) {
      const tok = await postForm('https://oauth2.googleapis.com/token', {
        code, client_id: config.google.clientId, client_secret: config.google.clientSecret,
        redirect_uri: redirectUri('google'), grant_type: 'authorization_code', code_verifier: f.verifier,
      });
      const c = decodeJwtPayload(tok.id_token);
      checkIdToken(c, { issuers: ['https://accounts.google.com', 'accounts.google.com'], aud: config.google.clientId, nonce: f.nonce });
      // Only keep the email when Google has verified it: the Owner rank is matched on it.
      const email = c.email && c.email_verified === true ? c.email : '';
      return { subject: c.sub, handle: email, usernameHint: c.given_name || c.name || c.email, displayName: c.name || '', avatarUrl: c.picture || '' };
    },
  },

  lichess: {
    label: 'Lichess',
    async authorizeUrl(f) {
      const q = new URLSearchParams({
        response_type: 'code', client_id: config.lichess.clientId, redirect_uri: redirectUri('lichess'),
        code_challenge_method: 'S256', code_challenge: f.challenge, state: f.state, scope: 'preference:read',
      });
      return `${config.lichess.host}/oauth?${q}`;
    },
    async profile(code, f) {
      const host = config.lichess.host;
      const tok = await postForm(`${host}/api/token`, {
        grant_type: 'authorization_code', code, code_verifier: f.verifier,
        redirect_uri: redirectUri('lichess'), client_id: config.lichess.clientId,
      });
      const headers = { Authorization: `Bearer ${tok.access_token}` };
      try {
        const acc = await fetchJson(`${host}/api/account`, { headers }, config.userAgent);
        if (!acc.ok || !acc.data?.id) throw new Error('Could not read the Lichess account.');
        const prefs = await fetchJson(`${host}/api/account/preferences`, { headers }, config.userAgent).catch(() => null);
        const a = acc.data;
        const pr = a.profile || {};
        const flag = String(pr.flag || pr.country || '').toUpperCase();
        const perf = (k) => (a.perfs?.[k]?.games > 0 ? a.perfs[k].rating : undefined);
        return {
          subject: a.id,
          handle: a.username,
          usernameHint: a.username,
          displayName: pr.realName || [pr.firstName, pr.lastName].filter(Boolean).join(' '),
          country: /^[A-Z]{2}$/.test(flag) ? flag : '',
          location: pr.location || '',
          ratingsSeed: { bullet: perf('bullet'), blitz: perf('blitz'), rapid: perf('rapid'), classical: perf('classical') },
          prefs: prefs?.ok ? prefs.data?.prefs || null : null,
        };
      } finally {
        // We only needed a one-time read: revoke the token immediately.
        fetchJson(`${host}/api/token`, { method: 'DELETE', headers }, config.userAgent).catch(() => {});
      }
    },
  },

  chesscom: {
    label: 'Chess.com',
    async authorizeUrl(f) {
      const m = await chesscomEndpoints();
      const q = new URLSearchParams({
        response_type: 'code', client_id: config.chesscom.clientId, redirect_uri: redirectUri('chesscom'),
        scope: config.chesscom.scope, state: f.state, nonce: f.nonce, code_challenge: f.challenge, code_challenge_method: 'S256',
      });
      return `${m.authorization_endpoint}?${q}`;
    },
    async profile(code, f) {
      const m = await chesscomEndpoints();
      const params = { grant_type: 'authorization_code', code, redirect_uri: redirectUri('chesscom'), client_id: config.chesscom.clientId, code_verifier: f.verifier };
      if (config.chesscom.clientSecret) params.client_secret = config.chesscom.clientSecret;
      const tok = await postForm(m.token_endpoint, params);
      const c = decodeJwtPayload(tok.id_token);
      checkIdToken(c, { issuers: [m.issuer || config.chesscom.issuer, config.chesscom.issuer], aud: config.chesscom.clientId, nonce: f.nonce });
      // Claim names per chess.com's OIDC docs may vary; accept the common ones.
      const username = c.preferred_username || c.username || c.nickname || '';
      const pub = username ? await chesscomProfile(username).catch(() => null) : null;
      const ratingsSeed = username ? await chesscomRatings(username) : null;
      if (m.revocation_endpoint && tok.access_token) {
        const rp = { token: tok.access_token, client_id: config.chesscom.clientId };
        if (config.chesscom.clientSecret) rp.client_secret = config.chesscom.clientSecret;
        postForm(m.revocation_endpoint, rp).catch(() => {});
      }
      return {
        subject: c.sub,
        handle: pub?.username || username,
        usernameHint: pub?.username || username || c.name,
        displayName: pub?.name || c.name || '',
        avatarUrl: pub?.avatar || c.picture || '',
        country: pub?.country || '',
        location: pub?.location || '',
        ratingsSeed,
      };
    },
  },
};

export const providerLabel = (p) => PROVIDERS[p]?.label || p;

function lichessSettingsPatch(user, prefs) {
  const m = mapLichessPrefs(prefs);
  return { gameplay: { ...user.settings.gameplay, ...m.gameplay }, theme: m.theme, themeId: m.themeId };
}

async function completeOAuth(req, res, provider, prof, flow) {
  if (flow.intent !== 'login') {
    const user = getUserById(flow.userId);
    if (!user) throw new HttpError(401, 'Please sign in again.');
    linkIdentity(user.id, provider, prof.subject, prof.handle);
    if (flow.intent === 'import' && provider === 'lichess' && prof.prefs) updateSettings(user, lichessSettingsPatch(user, prof.prefs));
    return `/#/settings/connections?${flow.intent === 'import' ? 'imported' : 'linked'}=${provider}`;
  }

  const ident = findIdentity(provider, prof.subject);
  let user = ident ? getUserById(ident.user_id) : null;
  let isNew = false;
  if (user) {
    run('UPDATE identities SET handle = ? WHERE provider = ? AND subject = ?', prof.handle || '', provider, String(prof.subject));
    if (provider === 'google') { syncOwners(); user = getUserById(user.id); }
    // Banned: no session, but a short-lived pass to the appeal page.
    if (isBanned(user)) return `/#/appeal/${createAppealPass(user.id)}`;
  } else {
    isNew = true;
    let settings = null;
    if (provider === 'lichess' && prof.prefs) {
      const m = mapLichessPrefs(prof.prefs);
      settings = { gameplay: sanitizeGameplay(m.gameplay), theme: m.theme, themeId: m.themeId };
    }
    user = createUser({
      usernameHint: prof.usernameHint, displayName: prof.displayName, country: prof.country,
      location: prof.location, ratingsSeed: prof.ratingsSeed, settings,
    });
    linkIdentity(user.id, provider, prof.subject, prof.handle);
    if (prof.avatarUrl) {
      const url = await importRemoteAvatar(user.id, prof.avatarUrl);
      if (url) setAvatar(user.id, url);
    }
    user = getUserById(user.id);
  }
  return signIn(req, res, user, provider, isNew);
}


export function authRouter() {
  const r = express.Router();
  const limiter = rateLimiter({ windowMs: 60_000, max: 30 });
  r.use((req, res, next) => (limiter.hit(req.ip) ? next() : res.status(429).type('text').send('Too many sign-in attempts. Wait a minute.')));

  const fail = (res, msg, intent = 'login') => {
    const dest = intent === 'login' ? '/#/login' : '/#/settings/connections';
    res.redirect(302, `${dest}?error=${encodeURIComponent(msg)}`);
  };

  r.get('/:provider', async (req, res) => {
    const p = req.params.provider;
    const impl = PROVIDERS[p];
    const intent = ['login', 'link', 'import'].includes(req.query.intent) ? req.query.intent : 'login';
    if (!impl || !config.providers[p]) return fail(res, `${providerLabel(p)} sign-in isn't set up on this server yet.`, intent);
    let userId = null;
    if (intent !== 'login') {
      const a = auth(req);
      if (!a?.session.mfa_ok) return fail(res, 'Sign in first.');
      userId = a.user.id;
    }
    const verifier = randomId(48);
    const flow = {
      provider: p, intent, userId, created: Date.now(),
      state: randomId(24), nonce: randomId(16), verifier,
      challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    };
    pending.set(flow.state, flow);
    // Bind the flow to this browser (stops login-CSRF with a stolen callback URL).
    appendCookie(res, cookie(OAUTH_COOKIE, flow.state, { maxAge: 600_000, path: '/auth' }));
    try {
      res.redirect(302, await impl.authorizeUrl(flow));
    } catch (e) {
      console.error(`[auth:${p}]`, e.message);
      fail(res, `Couldn't reach ${impl.label}.`, intent);
    }
  });

  r.get('/:provider/callback', async (req, res) => {
    const p = req.params.provider;
    const impl = PROVIDERS[p];
    const state = String(req.query.state || '');
    const flow = pending.get(state);
    pending.delete(state);
    const bound = parseCookies(req.headers.cookie)[OAUTH_COOKIE];
    appendCookie(res, cookie(OAUTH_COOKIE, '', { maxAge: 0, path: '/auth' }));
    if (!impl || !flow || flow.provider !== p || bound !== state) {
      return fail(res, 'That sign-in link expired or was opened in a different browser. Please try again.');
    }
    if (req.query.error) {
      return fail(res, req.query.error === 'access_denied' ? 'Sign-in was cancelled.' : `${impl.label} reported: ${String(req.query.error).slice(0, 60)}`, flow.intent);
    }
    try {
      const prof = await impl.profile(String(req.query.code || ''), flow);
      res.redirect(302, await completeOAuth(req, res, p, prof, flow));
    } catch (e) {
      console.error(`[auth:${p}]`, e.message);
      fail(res, e instanceof HttpError ? e.message : `Couldn't finish signing in with ${impl.label}.`, flow.intent);
    }
  });

  return r;
}
