// Shared between the server (Node) and the browser. No DOM or Node APIs here.

export const SITE_NAME = 'Outpost';

export const SPEEDS = ['bullet', 'blitz', 'rapid', 'classical'];

/** Quick-pairing pools shown in the lobby (minutes+increment seconds). */
export const QUICK_PAIRS = ['1+0', '2+1', '3+0', '3+2', '5+0', '5+3', '10+0', '10+5', '15+10', '30+0', '30+20'];

export const LIMITS = {
  usernameMin: 3,
  usernameMax: 20,
  displayName: 40,
  bio: 400,
  location: 60,
  chat: 240,
  avatarBytes: 600 * 1024,
  boardImageBytes: 2.5 * 1024 * 1024,
};

export const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{2,19}$/;

export const RESERVED_USERNAMES = new Set([
  'admin', 'administrator', 'root', 'system', 'support', 'help', 'mod', 'moderator', 'staff',
  'anonymous', 'guest', 'null', 'undefined', 'outpost', 'lichess', 'chesscom', 'google', 'api',
  'settings', 'login', 'logout', 'game', 'games', 'play', 'me', 'you', 'deleted',
]);

export const QUICK_CHAT = ['Hi!', 'Good luck!', 'Have fun!', 'Good game', 'Well played', 'Thanks!', 'Oops', 'Rematch?'];

export const DEFAULT_GAMEPLAY = Object.freeze({
  premove: true,
  autoQueen: 'premove', // 'never' | 'premove' | 'always'
  showLegal: true,
  highlightLast: true,
  coords: true,
  animation: 'normal', // 'none' | 'fast' | 'normal' | 'slow'
  sound: true,
  volume: 0.7,
  chat: true,
  confirmResign: true,
  camera: '3d', // '3d' | 'top'
  challenges: 'everyone', // 'everyone' | 'friends' | 'nobody'
});

const GAMEPLAY_ENUMS = {
  autoQueen: ['never', 'premove', 'always'],
  animation: ['none', 'fast', 'normal', 'slow'],
  camera: ['3d', 'top'],
  challenges: ['everyone', 'friends', 'nobody'],
};

/** Validate/merge gameplay settings. Unknown keys are dropped, bad values fall back to current/default. */
export function sanitizeGameplay(input, current = DEFAULT_GAMEPLAY) {
  const out = { ...DEFAULT_GAMEPLAY, ...current };
  if (!input || typeof input !== 'object') return out;
  for (const [k, def] of Object.entries(DEFAULT_GAMEPLAY)) {
    if (!(k in input)) continue;
    const v = input[k];
    if (typeof def === 'boolean') { if (typeof v === 'boolean') out[k] = v; }
    else if (typeof def === 'number') { if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.min(1, Math.max(0, v)); }
    else if (GAMEPLAY_ENUMS[k]?.includes(v)) out[k] = v;
  }
  return out;
}

/** "5+3" -> { initial: 300000, increment: 3000 }; "unlimited" -> { initial: null, increment: 0 } */
export function parseTc(str) {
  if (str === 'unlimited') return { initial: null, increment: 0 };
  const m = /^(\d{1,3}(?:\.\d{1,2})?)\+(\d{1,3})$/.exec(String(str || ''));
  if (!m) return null;
  const minutes = Number(m[1]);
  const inc = Number(m[2]);
  if (inc > 180 || minutes > 180) return null;
  if (minutes < 0.25 && !(minutes === 0 && inc >= 1)) return null;
  return { initial: Math.round(minutes * 60000), increment: inc * 1000 };
}

export function tcId({ initial, increment }) {
  if (initial == null) return 'unlimited';
  return `${+(initial / 60000).toFixed(2)}+${Math.round(increment / 1000)}`;
}

export function tcLabel(tc) {
  if (!tc || tc.initial == null) return '∞';
  const min = tc.initial / 60000;
  const frac = { 0.25: '¼', 0.5: '½', 0.75: '¾' }[min];
  return `${frac ?? +min.toFixed(2)}+${Math.round(tc.increment / 1000)}`;
}

export function speedOf(tc) {
  if (!tc || tc.initial == null) return 'unlimited';
  const est = tc.initial / 1000 + (40 * tc.increment) / 1000;
  if (est < 180) return 'bullet';
  if (est < 480) return 'blitz';
  if (est < 1500) return 'rapid';
  return 'classical';
}

export const SPEED_LABEL = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid', classical: 'Classical', unlimited: 'Unlimited' };
