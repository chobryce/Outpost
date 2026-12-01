// Flat piece icons for the 2D view, where 3D pieces seen from straight above all look like round
// tops. Every set here is original artwork drawn with canvas paths in a 256-unit box, filled with
// the theme's piece colours and outlined so it reads on any board. Sets are listed (with their
// names) in shared/constants.js as PIECE_SETS; 'outpost' is the default.
import * as THREE from 'three';

const S = 256;
const TYPES = ['k', 'q', 'r', 'b', 'n', 'p'];

// ---- colour helpers ------------------------------------------------------------------------------

function rgb(hex) {
  const n = parseInt(String(hex).replace('#', '').slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function luminance(hex) {
  const ch = rgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
function shade(hex, f) {
  const [r, g, b] = rgb(hex).map((v) => Math.round(Math.min(255, Math.max(0, f < 1 ? v * f : v + (255 - v) * (f - 1)))));
  return `rgb(${r}, ${g}, ${b})`;
}
/** Outline and inner-line colours that read against a given piece colour. */
function inks(fill) {
  const light = luminance(fill) > 0.35;
  return { light, outline: light ? '#17191d' : '#08090b', inner: light ? '#17191d' : 'rgba(255, 255, 255, 0.85)' };
}
function line(c, x1, y1, x2, y2) { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); }

// ---- Outpost (default): classic silhouettes on a pedestal ---------------------------------------

const OUTPOST = {
  p: {
    body(c) {
      c.moveTo(162, 78); c.arc(128, 78, 34, 0, Math.PI * 2);
      c.moveTo(92, 120);
      c.bezierCurveTo(92, 112, 164, 112, 164, 120);
      c.bezierCurveTo(164, 128, 148, 130, 148, 134);
      c.bezierCurveTo(150, 160, 172, 180, 178, 200);
      c.lineTo(78, 200);
      c.bezierCurveTo(84, 180, 106, 160, 108, 134);
      c.bezierCurveTo(108, 130, 92, 128, 92, 120);
      c.closePath();
    },
  },
  r: {
    body(c) {
      c.moveTo(72, 46); c.lineTo(102, 46); c.lineTo(102, 66); c.lineTo(114, 66); c.lineTo(114, 46);
      c.lineTo(142, 46); c.lineTo(142, 66); c.lineTo(154, 66); c.lineTo(154, 46); c.lineTo(184, 46);
      c.lineTo(184, 96); c.lineTo(166, 108); c.lineTo(170, 186); c.lineTo(182, 200); c.lineTo(74, 200);
      c.lineTo(86, 186); c.lineTo(90, 108); c.lineTo(72, 96); c.closePath();
    },
    detail(c) { line(c, 90, 108, 166, 108); line(c, 86, 186, 170, 186); },
  },
  n: {
    body(c) {
      c.moveTo(178, 200);
      c.bezierCurveTo(186, 150, 182, 100, 152, 70);
      c.lineTo(150, 38);
      c.lineTo(132, 56);
      c.bezierCurveTo(104, 60, 80, 82, 58, 110);
      c.bezierCurveTo(50, 122, 56, 140, 72, 140);
      c.bezierCurveTo(86, 140, 96, 132, 108, 132);
      c.bezierCurveTo(116, 140, 110, 150, 100, 158);
      c.bezierCurveTo(86, 172, 80, 186, 80, 200);
      c.closePath();
    },
    detail(c) {
      c.beginPath(); c.arc(112, 86, 7, 0, Math.PI * 2); c.fill();
      line(c, 68, 122, 76, 124);
      c.beginPath(); c.moveTo(160, 84); c.bezierCurveTo(170, 120, 170, 160, 166, 192); c.stroke();
    },
  },
  b: {
    body(c) {
      c.moveTo(140, 32); c.arc(128, 32, 12, 0, Math.PI * 2);
      c.moveTo(128, 46);
      c.bezierCurveTo(160, 64, 176, 96, 168, 122);
      c.bezierCurveTo(164, 136, 150, 144, 128, 146);
      c.bezierCurveTo(106, 144, 92, 136, 88, 122);
      c.bezierCurveTo(80, 96, 96, 64, 128, 46);
      c.closePath();
      c.moveTo(94, 156);
      c.bezierCurveTo(94, 148, 162, 148, 162, 156);
      c.bezierCurveTo(162, 164, 150, 164, 150, 168);
      c.bezierCurveTo(154, 182, 170, 192, 176, 200);
      c.lineTo(80, 200);
      c.bezierCurveTo(86, 192, 102, 182, 106, 168);
      c.bezierCurveTo(106, 164, 94, 164, 94, 156);
      c.closePath();
    },
    detail(c) { line(c, 112, 84, 146, 112); },
  },
  q: {
    body(c) {
      for (const [x, y] of [[70, 64], [98, 50], [128, 42], [158, 50], [186, 64]]) { c.moveTo(x + 11, y); c.arc(x, y, 11, 0, Math.PI * 2); }
      c.moveTo(80, 128);
      c.lineTo(70, 74); c.lineTo(104, 106); c.lineTo(98, 60); c.lineTo(128, 100); c.lineTo(158, 60);
      c.lineTo(152, 106); c.lineTo(186, 74); c.lineTo(176, 128);
      c.bezierCurveTo(168, 150, 176, 182, 184, 200);
      c.lineTo(72, 200);
      c.bezierCurveTo(80, 182, 88, 150, 80, 128);
      c.closePath();
    },
    detail(c) { line(c, 82, 136, 174, 136); },
  },
  k: {
    body(c) {
      c.moveTo(119, 16); c.lineTo(137, 16); c.lineTo(137, 32); c.lineTo(152, 32); c.lineTo(152, 48);
      c.lineTo(137, 48); c.lineTo(137, 64); c.lineTo(119, 64); c.lineTo(119, 48); c.lineTo(104, 48);
      c.lineTo(104, 32); c.lineTo(119, 32); c.closePath();
      c.moveTo(78, 128);
      c.bezierCurveTo(60, 100, 74, 72, 100, 72);
      c.bezierCurveTo(116, 72, 124, 82, 128, 92);
      c.bezierCurveTo(132, 82, 140, 72, 156, 72);
      c.bezierCurveTo(182, 72, 196, 100, 178, 128);
      c.bezierCurveTo(170, 150, 176, 182, 184, 200);
      c.lineTo(72, 200);
      c.bezierCurveTo(80, 182, 86, 150, 78, 128);
      c.closePath();
    },
    detail(c) { line(c, 80, 136, 176, 136); },
  },
};

function outpostPath(c, type) {
  c.beginPath();
  c.roundRect(60, 196, 136, 26, 9);
  OUTPOST[type].body(c);
}

function drawOutpost(c, type, fill) {
  const k = inks(fill);
  c.lineJoin = 'round';
  c.lineCap = 'round';
  outpostPath(c, type);
  c.fillStyle = fill;
  c.fill('nonzero');
  c.lineWidth = 9;
  c.strokeStyle = k.outline;
  c.stroke();
  // Pedestal on top, so its outline isn't crossed by the body's.
  c.beginPath();
  c.roundRect(60, 196, 136, 26, 9);
  c.fill();
  c.lineWidth = 7;
  c.stroke();
  if (OUTPOST[type].detail) {
    c.strokeStyle = k.inner;
    c.fillStyle = k.inner;
    c.lineWidth = 6;
    OUTPOST[type].detail(c);
  }
}

// ---- Sticker: the default shapes, die-cut with a thick white edge -------------------------------

function drawSticker(c, type, fill) {
  c.save();
  c.translate(128, 132);
  c.scale(0.84, 0.84);
  c.translate(-128, -128);
  c.lineJoin = 'round';
  c.lineCap = 'round';
  outpostPath(c, type);
  c.strokeStyle = 'rgba(0, 0, 0, 0.28)';
  c.lineWidth = 40;
  c.stroke();
  c.strokeStyle = '#ffffff';
  c.fillStyle = '#ffffff';
  c.lineWidth = 34;
  c.stroke();
  c.fill();
  drawOutpost(c, type, fill);
  c.restore();
}

// ---- Modern: built from plain geometric shapes, with small gaps between parts -------------------

function poly(c, pts) { c.moveTo(...pts[0]); for (const p of pts.slice(1)) c.lineTo(...p); c.closePath(); }
function disc(c, x, y, r) { c.moveTo(x + r, y); c.arc(x, y, r, 0, Math.PI * 2); }

const MODERN = {
  p: {
    body(c) { disc(c, 128, 90, 33); poly(c, [[106, 136], [150, 136], [170, 196], [86, 196]]); },
  },
  r: {
    body(c) {
      poly(c, [[82, 44], [106, 44], [106, 62], [118, 62], [118, 44], [138, 44], [138, 62], [150, 62], [150, 44], [174, 44], [174, 84], [82, 84]]);
      poly(c, [[94, 94], [162, 94], [170, 196], [86, 196]]);
    },
  },
  n: {
    body(c) { poly(c, [[92, 196], [110, 150], [80, 142], [60, 118], [98, 70], [122, 58], [134, 28], [150, 58], [174, 86], [184, 142], [172, 196]]); },
    detail(c) { c.beginPath(); c.arc(116, 94, 8, 0, Math.PI * 2); c.fill(); },
  },
  b: {
    body(c) {
      disc(c, 128, 34, 13);
      c.moveTo(128, 54); c.quadraticCurveTo(186, 104, 154, 146); c.lineTo(102, 146); c.quadraticCurveTo(70, 104, 128, 54); c.closePath();
      poly(c, [[108, 156], [148, 156], [166, 196], [90, 196]]);
    },
    detail(c) { line(c, 112, 120, 146, 88); },
  },
  q: {
    body(c) {
      for (const [x, y] of [[74, 64], [101, 52], [128, 44], [155, 52], [182, 64]]) disc(c, x, y, 10);
      poly(c, [[86, 150], [74, 80], [96, 118], [101, 68], [116, 114], [128, 60], [140, 114], [155, 68], [160, 118], [182, 80], [170, 150]]);
      poly(c, [[102, 160], [154, 160], [168, 196], [88, 196]]);
    },
  },
  k: {
    body(c) {
      poly(c, [[120, 20], [136, 20], [136, 36], [152, 36], [152, 52], [136, 52], [136, 72], [120, 72], [120, 52], [104, 52], [104, 36], [120, 36]]);
      poly(c, [[80, 84], [176, 84], [158, 150], [98, 150]]);
      poly(c, [[104, 160], [152, 160], [168, 196], [88, 196]]);
    },
  },
};

function drawModern(c, type, fill) {
  const k = inks(fill);
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.beginPath();
  MODERN[type].body(c);
  c.roundRect(74, 204, 108, 18, 6);
  c.fillStyle = fill;
  c.fill();
  c.lineWidth = 8;
  c.strokeStyle = k.outline;
  c.stroke();
  if (MODERN[type].detail) {
    c.strokeStyle = k.inner;
    c.fillStyle = k.inner;
    c.lineWidth = 8;
    MODERN[type].detail(c);
  }
}

// ---- Pixel: 16-wide pixel art. '#' is the piece, 'd' a detail; the outline is added around it ----

const PIXEL = {
  p: [
    '................',
    '................',
    '................',
    '................',
    '......####......',
    '.....######.....',
    '.....######.....',
    '......####......',
    '.....######.....',
    '......####......',
    '......####......',
    '.....######.....',
    '....########....',
    '...##########...',
    '...##########...',
  ],
  r: [
    '................',
    '................',
    '...##..##..##...',
    '...##########...',
    '...##########...',
    '....dddddddd....',
    '.....######.....',
    '.....######.....',
    '.....######.....',
    '.....######.....',
    '.....######.....',
    '....########....',
    '...##########...',
    '..############..',
    '..############..',
  ],
  n: [
    '................',
    '................',
    '.......#.#......',
    '......#####.....',
    '.....#######....',
    '....##d######...',
    '...##########...',
    '..###########...',
    '..###..######...',
    '.......######...',
    '......#######...',
    '.....########...',
    '....##########..',
    '...##########...',
    '...##########...',
  ],
  b: [
    '................',
    '.......##.......',
    '.......##.......',
    '......####......',
    '.....###d##.....',
    '....###d####....',
    '....##d#####....',
    '....########....',
    '.....######.....',
    '......####......',
    '.....dddddd.....',
    '......####......',
    '.....######.....',
    '...##########...',
    '...##########...',
  ],
  q: [
    '.......##.......',
    '..#...####...#..',
    '..##...##...##..',
    '..###.####.###..',
    '...##########...',
    '....########....',
    '.....######.....',
    '.....dddddd.....',
    '.....######.....',
    '.....######.....',
    '.....######.....',
    '....########....',
    '...##########...',
    '..############..',
    '..############..',
  ],
  k: [
    '.......##.......',
    '.....######.....',
    '.......##.......',
    '.......##.......',
    '....########....',
    '...##########...',
    '...##########...',
    '....########....',
    '.....######.....',
    '.....dddddd.....',
    '.....######.....',
    '....########....',
    '...##########...',
    '..############..',
    '..############..',
  ],
};

function drawPixel(c, type, fill) {
  const k = inks(fill);
  const rows = PIXEL[type];
  const at = (r, col) => (rows[r]?.[col] ?? '.');
  const solid = (r, col) => at(r, col) !== '.';
  const cell = 12;
  const x0 = (col) => 128 + (col - 8) * cell;
  const y0 = (r) => 38 + r * cell;
  // Outline: every empty cell touching the piece (including corners).
  c.fillStyle = k.outline;
  for (let r = -1; r <= rows.length; r++) {
    for (let col = -1; col <= 16; col++) {
      if (solid(r, col)) continue;
      let near = false;
      for (let dr = -1; dr <= 1 && !near; dr++) for (let dc = -1; dc <= 1; dc++) if (solid(r + dr, col + dc)) { near = true; break; }
      if (near) c.fillRect(x0(col), y0(r), cell, cell);
    }
  }
  const lit = shade(fill, k.light ? 1 : 1.25);
  const dark = shade(fill, k.light ? 0.78 : 0.7);
  for (let r = 0; r < rows.length; r++) {
    for (let col = 0; col < 16; col++) {
      const ch = at(r, col);
      if (ch === '.') continue;
      if (ch === 'd') c.fillStyle = k.light ? k.outline : 'rgba(255, 255, 255, 0.85)';
      else if (!solid(r, col + 1)) c.fillStyle = dark; // shaded right edge
      else if (!solid(r - 1, col)) c.fillStyle = lit;  // lit top edge
      else c.fillStyle = fill;
      c.fillRect(x0(col), y0(r), cell, cell);
    }
  }
}

// ---- Letters: a round token with the piece's letter, for maximum clarity ------------------------

const LETTER = { k: 'K', q: 'Q', r: 'R', b: 'B', n: 'N', p: 'P' };
const LETTER_FONT = '800 128px "Archivo Variable", system-ui, sans-serif';

function drawLetters(c, type, fill) {
  const k = inks(fill);
  c.beginPath();
  c.arc(128, 128, 96, 0, Math.PI * 2);
  c.fillStyle = fill;
  c.fill();
  c.lineWidth = 9;
  c.strokeStyle = k.outline;
  c.stroke();
  c.beginPath();
  c.arc(128, 128, 80, 0, Math.PI * 2);
  c.lineWidth = 3;
  c.strokeStyle = k.light ? 'rgba(23, 25, 29, 0.35)' : 'rgba(255, 255, 255, 0.35)';
  c.stroke();
  c.font = LETTER_FONT;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = k.light ? '#17191d' : '#ffffff';
  c.fillText(LETTER[type], 128, 136);
}

// ---- drawing & caching ----------------------------------------------------------------------------

const DRAW = { outpost: drawOutpost, sticker: drawSticker, modern: drawModern, pixel: drawPixel, letters: drawLetters };

/** Paint one icon into a canvas (any size). Redraws itself once if a set's font arrives later. */
function paint(cv, type, fill, set, onRedraw) {
  const draw = DRAW[set] || DRAW.outpost;
  const c = cv.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, cv.width, cv.height);
  // Draw the icon on its own layer, then lay it down once with a soft shadow under the whole shape.
  const layer = document.createElement('canvas');
  layer.width = layer.height = S;
  const lc = layer.getContext('2d');
  lc.imageSmoothingEnabled = set !== 'pixel';
  draw(lc, type, fill);
  const k = cv.width / S;
  c.save();
  c.shadowColor = 'rgba(0, 0, 0, 0.32)';
  c.shadowBlur = 10 * k;
  c.shadowOffsetY = 5 * k;
  c.imageSmoothingQuality = 'high';
  c.drawImage(layer, 0, 0, cv.width, cv.height);
  c.restore();
  if (set === 'letters' && document.fonts && !document.fonts.check(LETTER_FONT)) {
    document.fonts.load(LETTER_FONT).then(() => { if (document.fonts.check(LETTER_FONT)) { paint(cv, type, fill, set); onRedraw?.(); } }, () => {});
  }
}

/** A canvas showing one piece, for menus and previews. */
export function pieceIconCanvas(type, fill, set = 'outpost', size = 64) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  paint(cv, type, fill, set);
  return cv;
}

const cache = new Map();

/** A texture for one piece, in one colour and set (cached). */
export function flatPieceTexture(type, fill, set = 'outpost') {
  const key = `${set}:${type}:${fill}`;
  if (!cache.has(key)) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    paint(cv, type, fill, set, () => { t.needsUpdate = true; });
    cache.set(key, t);
  }
  return cache.get(key);
}

export { TYPES as PIECE_TYPES };
export const FLAT_SIZE = 0.92; // in squares
