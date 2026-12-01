import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

try { process.loadEnvFile(); } catch { /* no .env file — fine */ }

const env = process.env;
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const port = Number(env.PORT) || 3000;
const publicUrl = (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/+$/, '');
const url = new URL(publicUrl);

export const config = {
  port,
  host: env.HOST || '0.0.0.0',
  publicUrl,
  origin: url.origin,
  secureCookies: url.protocol === 'https:',
  trustProxy: env.TRUST_PROXY === '1',
  dataDir: path.resolve(ROOT, env.DATA_DIR || 'data'),
  siteName: env.SITE_NAME || 'Outpost',
  contact: env.CONTACT || '',
  devLogin: env.DEV_LOGIN === '1' || process.argv.includes('--dev'),
  // Google accounts (verified emails) that get the Owner rank and moderation tools. Comma-separated.
  ownerEmails: (env.OWNER_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean),
  // Backup: account ids (shown by `npm run users`) that are owners whatever they sign in with.
  ownerUserIds: (env.OWNER_USER_IDS || '').split(',').map((e) => e.trim()).filter(Boolean),

  google: {
    clientId: env.GOOGLE_CLIENT_ID || '',
    clientSecret: env.GOOGLE_CLIENT_SECRET || '',
  },
  lichess: {
    host: (env.LICHESS_HOST || 'https://lichess.org').replace(/\/+$/, ''),
    // Lichess needs no registration: any unique client id works.
    clientId: env.LICHESS_CLIENT_ID || url.host,
  },
  chesscom: {
    // Chess.com OAuth requires an approved application: https://www.chess.com/club/chess-com-developer-community
    clientId: env.CHESSCOM_CLIENT_ID || '',
    clientSecret: env.CHESSCOM_CLIENT_SECRET || '',
    issuer: (env.CHESSCOM_ISSUER || 'https://oauth.chess.com').replace(/\/+$/, ''),
    scope: env.CHESSCOM_SCOPES || 'openid profile',
  },
};

// Local testing only: with DEV_LOGIN on (where anyone can already sign in as anyone), these dev names are owners too.
config.ownerDevNames = config.devLogin ? (env.OWNER_DEV_NAMES || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean) : [];

config.providers = {
  google: Boolean(config.google.clientId && config.google.clientSecret),
  lichess: env.LICHESS_DISABLED !== '1',
  chesscom: Boolean(config.chesscom.clientId),
  dev: config.devLogin,
};

/** User-Agent for outbound API calls. chess.com's PubAPI asks for contact info in it. */
config.userAgent = `${config.siteName}/1.0 (+${publicUrl}${config.contact ? `; contact: ${config.contact}` : ''})`;

fs.mkdirSync(path.join(config.dataDir, 'uploads'), { recursive: true });
