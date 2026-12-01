// Flat piece icons for the top-down (2D) view, where 3D pieces seen from straight above all look
// like round tops. Original silhouettes drawn with canvas paths in a 256-unit box, filled with the
// theme's piece colours and outlined for contrast on any board.
import * as THREE from 'three';

const S = 256;

/** Each shape draws into the current path; `detail` adds the inner lines (eye, slit, collars). */
const SHAPES = {
  p: {
    body(c) {
      c.moveTo(128, 40);
      c.arc(128, 78, 34, -Math.PI / 2, Math.PI * 1.5);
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
      c.bezierCurveTo(186, 150, 182, 100, 152, 70);   // back of the neck up to the mane
      c.lineTo(150, 38);                                // ear
      c.lineTo(132, 56);
      c.bezierCurveTo(104, 60, 80, 82, 58, 110);        // forehead down to the nose
      c.bezierCurveTo(50, 122, 56, 140, 72, 140);       // muzzle
      c.bezierCurveTo(86, 140, 96, 132, 108, 132);      // jaw
      c.bezierCurveTo(116, 140, 110, 150, 100, 158);    // chin into the throat
      c.bezierCurveTo(86, 172, 80, 186, 80, 200);       // front of the neck
      c.closePath();
    },
    detail(c) {
      c.beginPath(); c.arc(112, 86, 7, 0, Math.PI * 2); c.fill();          // eye
      c.beginPath(); c.moveTo(68, 122); c.lineTo(76, 124); c.stroke();    // nostril
      c.beginPath(); c.moveTo(160, 84); c.bezierCurveTo(170, 120, 170, 160, 166, 192); c.stroke(); // mane
    },
  },
  b: {
    body(c) {
      c.moveTo(128, 20);
      c.arc(128, 32, 12, -Math.PI / 2, Math.PI * 1.5);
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
    detail(c) { line(c, 112, 84, 146, 112); },  // the mitre's slit
  },
  q: {
    body(c) {
      const tips = [[70, 64], [98, 50], [128, 42], [158, 50], [186, 64]];
      for (const [x, y] of tips) { c.moveTo(x + 11, y); c.arc(x, y, 11, 0, Math.PI * 2); }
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

function line(c, x1, y1, x2, y2) { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); }

function luminance(hex) {
  const n = parseInt(String(hex).replace('#', '').slice(0, 6), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

function draw(type, fill) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const c = cv.getContext('2d');
  const light = luminance(fill) > 0.35;
  const outline = light ? '#17191d' : '#08090b';
  const inner = light ? '#17191d' : 'rgba(255, 255, 255, 0.82)';
  c.lineJoin = 'round';
  c.lineCap = 'round';
  // Soft shadow under the piece, so it sits on the board instead of floating.
  c.save();
  c.shadowColor = 'rgba(0, 0, 0, 0.35)';
  c.shadowBlur = 10;
  c.shadowOffsetY = 5;
  c.beginPath();
  c.roundRect(60, 196, 136, 26, 9);
  SHAPES[type].body(c);
  c.fillStyle = fill;
  c.fill('nonzero');
  c.restore();
  // Outline everything, base included.
  c.beginPath();
  c.roundRect(60, 196, 136, 26, 9);
  SHAPES[type].body(c);
  c.lineWidth = 9;
  c.strokeStyle = outline;
  c.stroke();
  c.beginPath();
  c.roundRect(60, 196, 136, 26, 9);
  c.fillStyle = fill;
  c.fill();
  c.lineWidth = 7;
  c.stroke();
  // Inner details.
  if (SHAPES[type].detail) {
    c.strokeStyle = inner;
    c.fillStyle = inner;
    c.lineWidth = 6;
    SHAPES[type].detail(c);
  }
  return cv;
}

const cache = new Map();

/** A texture for one piece in one colour (cached). */
export function flatPieceTexture(type, fill) {
  const key = `${type}:${fill}`;
  if (!cache.has(key)) {
    const t = new THREE.CanvasTexture(draw(type, fill));
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    cache.set(key, t);
  }
  return cache.get(key);
}

export const FLAT_SIZE = 0.92; // in squares
