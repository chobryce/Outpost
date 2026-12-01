// Board/piece theme presets and validation. Shared by server (validation) and client (rendering).

export const SURFACE_KINDS = ['solid', 'wood', 'marble', 'granite', 'clouds', 'ocean', 'ice', 'slate', 'paper', 'felt', 'metal'];
export const SQUARE_KINDS = [...SURFACE_KINDS, 'image']; // custom images are allowed for squares only
export const PIECE_KINDS = ['lacquer', 'matte', 'wood', 'marble', 'granite', 'metal', 'glass', 'pearl', 'clouds', 'ocean'];
export const ENV_KINDS = ['study', 'studio', 'sky', 'sunset', 'night'];

export const KIND_LABEL = {
  solid: 'Solid colour', wood: 'Wood', marble: 'Marble', granite: 'Granite', clouds: 'Clouds', ocean: 'Ocean',
  ice: 'Ice', slate: 'Slate', paper: 'Rice paper', felt: 'Felt', metal: 'Brushed metal', image: 'Custom image',
  lacquer: 'Lacquered', matte: 'Matte', glass: 'Glass', pearl: 'Pearl',
};
export const ENV_LABEL = { study: 'Study (warm)', studio: 'Studio', sky: 'Sky & ocean', sunset: 'Sunset sea', night: 'Night' };

const s = (kind, color, color2, scale = 1) => ({ kind, color, color2, scale });
const p = (kind, color, color2, gloss = 0.6) => ({ kind, color, color2, gloss });

export const PRESETS = [
  {
    id: 'cherry-granite', name: 'Cherrywood & Granite',
    theme: {
      board: { light: s('granite', '#d2cdc6', '#6d665f'), dark: s('wood', '#8e3b22', '#4f1c0d'), frame: s('wood', '#6b2616', '#36100a'), gloss: 0.55, coordColor: '#f3dfc2' },
      pieces: { white: p('wood', '#f1ddb9', '#c49d6c', 0.7), black: p('wood', '#3b2418', '#160b06', 0.7) },
      env: { kind: 'study' },
    },
  },
  {
    id: 'clouds-ocean', name: 'Blue Clouds & Ocean',
    theme: {
      board: { light: s('clouds', '#8fcbff', '#ffffff'), dark: s('ocean', '#0a4877', '#5cc8ec'), frame: s('marble', '#e9f2f9', '#93b3c9'), gloss: 0.75, coordColor: '#1f4e6e' },
      pieces: { white: p('pearl', '#f8f6f1', '#cfe6ff', 0.8), black: p('ocean', '#0b3a66', '#2aa6d6', 0.85) },
      env: { kind: 'sky' },
    },
  },
  {
    id: 'tournament', name: 'Tournament Walnut',
    theme: {
      board: { light: s('wood', '#e7c99a', '#c59a62'), dark: s('wood', '#6e4426', '#3c2210'), frame: s('wood', '#4a2b16', '#211108'), gloss: 0.45, coordColor: '#ead4ae' },
      pieces: { white: p('wood', '#efdbb2', '#cba873', 0.65), black: p('wood', '#2b1d14', '#100904', 0.65) },
      env: { kind: 'study' },
    },
  },
  {
    id: 'marble-hall', name: 'Marble Hall',
    theme: {
      board: { light: s('marble', '#eeece6', '#8d9091'), dark: s('marble', '#2d5b4e', '#a9cfbf'), frame: s('marble', '#1c1c1e', '#77777b'), gloss: 0.85, coordColor: '#ddd6c6' },
      pieces: { white: p('marble', '#f3f1eb', '#a2a2a2', 0.85), black: p('marble', '#1b1b1d', '#8f8f94', 0.85) },
      env: { kind: 'studio' },
    },
  },
  {
    id: 'midnight-glass', name: 'Midnight Glass',
    theme: {
      board: { light: s('slate', '#7d8ca2', '#4c5a6d'), dark: s('slate', '#1a1f2b', '#0a0d13'), frame: s('metal', '#2a2f3a', '#11141a'), gloss: 0.9, coordColor: '#a3b8da' },
      pieces: { white: p('glass', '#eef8ff', '#bfe3ff', 1), black: p('glass', '#3a2f63', '#7a66d6', 1) },
      env: { kind: 'night' },
    },
  },
  {
    id: 'gold-onyx', name: 'Gold & Onyx',
    theme: {
      board: { light: s('marble', '#efe6d0', '#b79a5c'), dark: s('marble', '#161616', '#5c5c5c'), frame: s('metal', '#b98f2e', '#6b5017'), gloss: 0.85, coordColor: '#f5e5bb' },
      pieces: { white: p('metal', '#e6c25e', '#9c7a28', 0.8), black: p('metal', '#3b3b40', '#18181b', 0.8) },
      env: { kind: 'studio' },
    },
  },
  {
    id: 'classic-green', name: 'Classic Green',
    theme: {
      board: { light: s('solid', '#eeeed2', '#e2e2c4'), dark: s('solid', '#769656', '#6a8a4c'), frame: s('solid', '#3d4b2d', '#2c3820'), gloss: 0.25, coordColor: '#eeeed2' },
      pieces: { white: p('lacquer', '#f8f6ef', '#d8d4c8', 0.55), black: p('lacquer', '#2f2d2b', '#141312', 0.55) },
      env: { kind: 'studio' },
    },
  },
  {
    id: 'classic-brown', name: 'Classic Brown',
    theme: {
      board: { light: s('solid', '#f0d9b5', '#e6cda5'), dark: s('solid', '#b58863', '#a67b58'), frame: s('wood', '#6e4b2e', '#3e2816'), gloss: 0.25, coordColor: '#f0d9b5' },
      pieces: { white: p('lacquer', '#f7efe1', '#d9ccb5', 0.55), black: p('lacquer', '#3b2a22', '#1a110c', 0.55) },
      env: { kind: 'study' },
    },
  },
  {
    id: 'glacier', name: 'Glacier',
    theme: {
      board: { light: s('ice', '#eaf6fd', '#a6d3ef'), dark: s('ice', '#4c84b0', '#cdeaff'), frame: s('marble', '#f3f7fa', '#b3cbdc'), gloss: 0.9, coordColor: '#2b5d85' },
      pieces: { white: p('glass', '#f6fbff', '#d8efff', 0.7), black: p('glass', '#1c4f8c', '#0a2b55', 0.9) },
      env: { kind: 'sunset' },
    },
  },
  {
    id: 'sakura', name: 'Sakura Ink',
    theme: {
      board: { light: s('paper', '#f6ece6', '#e3c9bf'), dark: s('slate', '#3a3440', '#1d1922'), frame: s('wood', '#2a1e1c', '#0f0a09'), gloss: 0.6, coordColor: '#f4b9c8' },
      pieces: { white: p('lacquer', '#f6c6d2', '#e597ab', 0.8), black: p('lacquer', '#1c1a20', '#0a090c', 0.85) },
      env: { kind: 'sunset' },
    },
  },
  {
    id: 'slate-copper', name: 'Slate & Copper',
    theme: {
      board: { light: s('slate', '#9ba4a9', '#6b747a'), dark: s('slate', '#3c444a', '#20262a'), frame: s('wood', '#2e2a27', '#14110f'), gloss: 0.35, coordColor: '#da9d6c' },
      pieces: { white: p('metal', '#dc8d5a', '#8d4e2a', 0.75), black: p('metal', '#45494f', '#1e2125', 0.75) },
      env: { kind: 'studio' },
    },
  },
  {
    id: 'amethyst', name: 'Amethyst Night',
    theme: {
      board: { light: s('marble', '#ece4f6', '#b7a0d6'), dark: s('marble', '#5f4590', '#d6c3f2'), frame: s('metal', '#3a2d52', '#1a1326'), gloss: 0.85, coordColor: '#e3d3ff' },
      pieces: { white: p('pearl', '#fbf8ff', '#e2d3ff', 0.8), black: p('glass', '#3c1f6a', '#9c6bff', 1) },
      env: { kind: 'night' },
    },
  },
];

export const DEFAULT_THEME_ID = 'clouds-ocean';

export function presetById(id) {
  return PRESETS.find((x) => x.id === id) || null;
}

export function defaultTheme() {
  return structuredClone(presetById(DEFAULT_THEME_ID).theme);
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const IMG_RE = /^(?:\/uploads\/[A-Za-z0-9_-]{6,64}\.(?:webp|jpg|png)|data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/=]{16,4000000})$/;

const hex = (v, fb) => (typeof v === 'string' && HEX_RE.test(v) ? v.toLowerCase() : fb);
const num = (v, lo, hi, fb) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fb);
const pick = (v, list, fb) => (list.includes(v) ? v : fb);

/**
 * Validate a theme object. Unknown keys are dropped; invalid values fall back to the default theme.
 * @param {object} input
 * @param {{ allowImage?: (url:string)=>boolean }} opts  extra ownership check for uploaded images (server side)
 */
export function sanitizeTheme(input, opts = {}) {
  const def = defaultTheme();
  const t = input && typeof input === 'object' ? input : {};
  const okImg = (u) => typeof u === 'string' && IMG_RE.test(u) && (!opts.allowImage || opts.allowImage(u));

  const surface = (v, d, kinds) => {
    const o = v && typeof v === 'object' ? v : {};
    const out = {
      kind: pick(o.kind, kinds, d.kind),
      color: hex(o.color, d.color),
      color2: hex(o.color2, d.color2),
      scale: num(o.scale, 0.25, 4, 1),
    };
    if (out.kind === 'image') {
      if (okImg(o.image)) out.image = o.image;
      else out.kind = d.kind === 'image' ? 'solid' : d.kind;
    }
    return out;
  };
  const piece = (v, d) => {
    const o = v && typeof v === 'object' ? v : {};
    return { kind: pick(o.kind, PIECE_KINDS, d.kind), color: hex(o.color, d.color), color2: hex(o.color2, d.color2), gloss: num(o.gloss, 0, 1, d.gloss) };
  };

  const b = t.board && typeof t.board === 'object' ? t.board : {};
  const board = {
    light: surface(b.light, def.board.light, SQUARE_KINDS),
    dark: surface(b.dark, def.board.dark, SQUARE_KINDS),
    frame: surface(b.frame, def.board.frame, SURFACE_KINDS),
    gloss: num(b.gloss, 0, 1, def.board.gloss),
    coordColor: hex(b.coordColor, def.board.coordColor),
  };
  if (okImg(b.fullImage)) {
    board.fullImage = b.fullImage;
    board.fullImageChecker = num(b.fullImageChecker, 0, 1, 0.35);
  }
  const pc = t.pieces && typeof t.pieces === 'object' ? t.pieces : {};
  return {
    board,
    pieces: { white: piece(pc.white, def.pieces.white), black: piece(pc.black, def.pieces.black) },
    env: { kind: pick(t.env?.kind, ENV_KINDS, def.env.kind) },
  };
}

/** All uploaded image URLs referenced by a theme (used to clean up replaced uploads). */
export function themeImages(theme) {
  const out = [];
  if (theme?.board?.fullImage) out.push(theme.board.fullImage);
  for (const k of ['light', 'dark']) if (theme?.board?.[k]?.kind === 'image' && theme.board[k].image) out.push(theme.board[k].image);
  return out.filter((u) => u.startsWith('/uploads/'));
}

// ---- Lichess preference mapping -------------------------------------------------------------

const LICHESS_BOARD = {
  brown: 'classic-brown', wood: 'tournament', wood2: 'tournament', wood3: 'tournament', wood4: 'tournament',
  maple: 'tournament', maple2: 'tournament', leather: 'cherry-granite', canvas: 'tournament',
  blue: 'glacier', blue2: 'glacier', blue3: 'glacier', 'blue-marble': 'glacier',
  green: 'classic-green', 'green-plastic': 'classic-green', olive: 'classic-green', ic: 'classic-green',
  marble: 'marble-hall', grey: 'slate-copper', metal: 'slate-copper', newspaper: 'slate-copper',
  purple: 'amethyst', 'purple-diag': 'amethyst', pink: 'sakura',
};
const LICHESS_3D = {
  Rosewood: 'cherry-granite', 'China-Scarlet': 'cherry-granite', Woodi: 'tournament', 'Light-Wood': 'tournament',
  Marble: 'marble-hall', Jade: 'marble-hall', 'China-Green': 'marble-hall', 'Gold-Silver': 'gold-onyx',
  'Brushed-Aluminium': 'slate-copper', 'Black-White-Aluminium': 'slate-copper', 'Power-Coated': 'slate-copper',
  'China-Grey': 'slate-copper', 'China-Blue': 'glacier', 'Classic-Blue': 'glacier', Wax: 'classic-brown',
};

/** Map lichess /api/account/preferences -> { gameplay, themeId, theme } */
export function mapLichessPrefs(prefs = {}) {
  const gameplay = {};
  if (typeof prefs.premove === 'boolean') gameplay.premove = prefs.premove;
  if ([1, 2, 3].includes(prefs.autoQueen)) gameplay.autoQueen = { 1: 'never', 2: 'premove', 3: 'always' }[prefs.autoQueen];
  if (typeof prefs.coords === 'number') gameplay.coords = prefs.coords !== 0;
  if ([0, 1, 2, 3].includes(prefs.animation)) gameplay.animation = ['none', 'fast', 'normal', 'slow'][prefs.animation];
  if (typeof prefs.confirmResign === 'number') gameplay.confirmResign = prefs.confirmResign === 1;
  if (typeof prefs.highlight === 'boolean') gameplay.highlightLast = prefs.highlight;
  if (typeof prefs.destination === 'boolean') gameplay.showLegal = prefs.destination;
  if (prefs.soundSet === 'silent') gameplay.sound = false;
  // Lichess 2D piece sets that have a close Outpost match; everything else keeps the default.
  const set2d = { pixel: 'pixel', letter: 'letters', shapes: 'modern' }[prefs.pieceSet];
  if (set2d) gameplay.pieceSet = set2d;

  const themeId = (prefs.is3d && LICHESS_3D[prefs.theme3d]) || LICHESS_BOARD[prefs.theme] || DEFAULT_THEME_ID;
  const theme = structuredClone(presetById(themeId).theme);
  if (prefs.is3d) {
    if (prefs.pieceSet3d === 'Glass') { theme.pieces.white = p('glass', '#eef8ff', '#bfe3ff', 1); theme.pieces.black = p('glass', '#2a3550', '#5b7bb5', 1); }
    if (prefs.pieceSet3d === 'Metal') { theme.pieces.white = p('metal', '#d9dde2', '#9aa1a9', 0.8); theme.pieces.black = p('metal', '#3a3d42', '#18191c', 0.8); }
    if (['Wood', 'ModernWood', 'Staunton'].includes(prefs.pieceSet3d)) { theme.pieces.white = p('wood', '#efdbb2', '#cba873', 0.65); theme.pieces.black = p('wood', '#2b1d14', '#100904', 0.65); }
  }
  return { gameplay, themeId, theme };
}
