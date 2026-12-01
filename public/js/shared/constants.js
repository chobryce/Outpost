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
  modReason: 300,
  avatarBytes: 600 * 1024,
  boardImageBytes: 2.5 * 1024 * 1024,
};

export const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{2,19}$/;

export const RESERVED_USERNAMES = new Set([
  'admin', 'administrator', 'root', 'system', 'support', 'help', 'mod', 'moderator', 'staff',
  'anonymous', 'guest', 'null', 'undefined', 'outpost', 'lichess', 'chesscom', 'google', 'api',
  'settings', 'login', 'logout', 'game', 'games', 'play', 'me', 'you', 'deleted', 'owner', 'helper', 'media',
]);

/**
 * Site ranks, shown as badges left of the username. Nobody picks their own: the Owner badge
 * comes from OWNER_EMAILS in .env, and the owner hands out the rest (to anyone, themselves included).
 * `mod` is the moderation level: 3 = owner, 2 = admin, 1 = helper, 0 = cosmetic only.
 * To add a rank: add an entry here and a .rank-<id> colour in app.css.
 */
export const RANKS = Object.freeze({
  owner: { label: 'Owner', blurb: 'Runs this server', mod: 3 },
  admin: { label: 'Admin', blurb: 'Can warn, mute and ban players', mod: 2 },
  helper: { label: 'Helper', blurb: 'Junior admin: can warn and mute players', mod: 1 },
  media: { label: 'Media', blurb: 'Streamer or content creator', mod: 0 },
  cool: { label: 'Cool', blurb: 'Officially cool', mod: 0 },
});
/** Ranks the owner can hand out (the Owner badge itself only comes from .env). */
export const ASSIGNABLE_RANKS = ['admin', 'helper', 'media', 'cool'];

/**
 * Titles the owner can hand out. The official four need the player's best rating (any speed)
 * to meet the floor when awarded; once given they're kept, like real titles. Any other
 * 1–6 letters or digits (GOAT, BOSS…) is a custom title with no requirement.
 */
export const TITLES = Object.freeze({
  GM: { name: 'Grandmaster', min: 2500, tier: 'gold' },
  IM: { name: 'International Master', min: 2400, tier: 'silver' },
  FM: { name: 'FIDE Master', min: 2300, tier: 'bronze' },
  CM: { name: 'Candidate Master', min: 2200, tier: 'steel' },
});
export const TITLE_RE = /^[A-Za-z0-9]{1,6}$/;
export const titleInfo = (t) => TITLES[t] || (t ? { name: 'Custom title', min: 0, tier: 'custom' } : null);

/** Ban categories. `notice` is what everyone sees on the profile; the written reason stays with staff. */
export const BAN_CATEGORIES = Object.freeze({
  fairplay: { label: 'Fair play (cheating)', notice: 'This account was closed for violating the fair play policy.' },
  abuse: { label: 'Abuse or harassment', notice: 'This account was closed for abusive behaviour.' },
  spam: { label: 'Spam', notice: 'This account was closed for spam.' },
  impersonation: { label: 'Impersonation', notice: 'This account was closed for impersonation.' },
  legal: { label: 'Legal reasons', notice: 'This account was closed for legal reasons.' },
  other: { label: 'Other rule violation', notice: 'This account was closed for breaking the rules.' },
});
export const RATING_MIN = 100;
export const RATING_MAX = 4000;

/** "What's your level?" for new players. Early games correct a wrong pick fast. */
export const SKILL_LEVELS = Object.freeze([
  { id: 'newbie', label: 'Complete newbie', rating: 100, blurb: 'Just learning how the pieces move' },
  { id: 'beginner', label: 'Beginner', rating: 400, blurb: 'Know the rules, still blundering pieces' },
  { id: 'casual', label: 'Casual beginner', rating: 800, blurb: 'Play now and then, learning tactics' },
  { id: 'intermediate', label: 'Intermediate', rating: 1200, blurb: 'Play often, know some openings' },
  { id: 'advanced', label: 'Advanced', rating: 1600, blurb: 'Solid club player' },
  { id: 'expert', label: 'Expert', rating: 2000, blurb: 'Strong tournament player' },
]);

/** Why a ban or mute was lifted early. The player is told the reason (and the staff note). */
export const LIFT_REASONS = Object.freeze({
  appeal: 'Appeal accepted',
  mistake: 'Issued by mistake',
  evidence: 'Not enough evidence',
  served: 'Enough time served',
  pardon: 'Second chance',
  other: 'Other',
});

/** What a player can report someone for. Anyone can report anyone, staff and the owner included. */
export const REPORT_CATEGORIES = Object.freeze({
  cheating: 'Cheating or engine use',
  abuse: 'Abuse, harassment or hate',
  spam: 'Spam or advertising',
  profile: 'Inappropriate name, picture or bio',
  impersonation: 'Impersonation',
  sandbagging: 'Losing on purpose or stalling',
  other: 'Something else',
});

/** How staff close a report. The reporter is told the outcome. */
export const REPORT_OUTCOMES = Object.freeze({
  actioned: { label: 'Action taken', reporter: 'We looked into it and took action. Thanks for reporting.' },
  noviolation: { label: 'No rule broken', reporter: "We looked into it and didn't find a rule being broken." },
  duplicate: { label: 'Already handled', reporter: 'This was already being handled. Thanks for reporting.' },
});

/** Extra powers the owner or an admin can grant a helper. */
export const GRANTABLE_PERMS = Object.freeze({
  unban: 'Unban players without asking',
});

/** Moderation presets, in minutes. null = permanent. */
export const MUTE_DURATIONS = [[10, '10 minutes'], [60, '1 hour'], [1440, '1 day'], [10080, '1 week'], [null, 'Permanently']];
export const BAN_DURATIONS = [[60, '1 hour'], [1440, '1 day'], [10080, '1 week'], [43200, '30 days'], [null, 'Permanently']];

export const QUICK_CHAT = ['Hi!', 'Good luck!', 'Have fun!', 'Good game', 'Well played', 'Thanks!', 'Oops', 'Rematch?'];

/** Piece icon sets for the 2D board. The first is the default. */
export const PIECE_SETS = [
  { id: 'outpost', name: 'Outpost', blurb: 'Classic shapes on a stand' },
  { id: 'modern', name: 'Modern', blurb: 'Clean geometric shapes' },
  { id: 'sticker', name: 'Sticker', blurb: 'Die-cut, with a white edge' },
  { id: 'pixel', name: 'Pixel', blurb: 'Retro pixel art' },
  { id: 'letters', name: 'Letters', blurb: 'K, Q, R, B, N, P on a token' },
];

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
  pieceSet: 'outpost', // 2D piece icons, see PIECE_SETS
  challenges: 'everyone', // 'everyone' | 'friends' | 'nobody'
});

const GAMEPLAY_ENUMS = {
  autoQueen: ['never', 'premove', 'always'],
  animation: ['none', 'fast', 'normal', 'slow'],
  camera: ['3d', 'top'],
  pieceSet: PIECE_SETS.map((s) => s.id),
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
