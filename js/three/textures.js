// Procedural surface textures (wood, marble, granite, clouds, ocean, ...) rendered to canvases.
// Expensive noise "patterns" are cached separately from cheap colourisation, so dragging a
// colour picker in the theme editor only re-colours.
import { makeNoise } from './noise.js';

const TAU = Math.PI * 2;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

function sampler(noise, cyl) {
  if (!cyl) return (u, v, fu, fv, o) => noise.noise2(u * fu + o * 17.31, v * fv + o * 7.13);
  return (u, v, fu, fv, o) => {
    const a = u * TAU;
    const r = fu / TAU;
    return noise.noise3(Math.cos(a) * r + o * 17.31, Math.sin(a) * r + o * 3.71, v * fv);
  };
}

function fbm(N, u, v, fu, fv, oct, o) {
  let sum = 0, amp = 0.5, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * N(u, v, fu, fv, o + i * 3);
    norm += amp; amp *= 0.5; fu *= 2; fv *= 2;
  }
  return sum / norm;
}

function turb(N, u, v, fu, fv, oct, o) {
  let sum = 0, amp = 0.5, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * Math.abs(N(u, v, fu, fv, o + i * 3));
    norm += amp; amp *= 0.5; fu *= 2; fv *= 2;
  }
  return sum / norm;
}

/** Each generator fills two channels in [0,1]: a = main feature, b = secondary/tonal. */
const GENERATORS = {
  solid(u, v, N, s) { return [fbm(N, u, v, 6 * s, 6 * s, 3, 1) * 0.5 + 0.5, 0.5]; },
  wood(u, v, N, s, cyl) {
    let across, streak;
    if (cyl) {
      const warp = fbm(N, u, v, 3 * s, 1.1 * s, 4, 1);
      across = u * Math.max(4, Math.round(9 * s)) + warp * 1.25;
      streak = fbm(N, u, v, 110 * s, 1.6 * s, 3, 5);
    } else {
      const warp = fbm(N, u, v, 1.1 * s, 3 * s, 4, 1);
      across = v * 8 * s + warp * 1.7;
      streak = fbm(N, u, v, 1.6 * s, 110 * s, 3, 5);
    }
    const ring = 0.5 + 0.5 * Math.sin(across * TAU);
    const late = ring * ring * ring * ring;
    const a = clamp01(late * 0.72 + (streak * 0.5 + 0.5) * 0.42 - 0.06);
    return [a, fbm(N, u, v, 2 * s, 2 * s, 3, 9) * 0.5 + 0.5];
  },
  marble(u, v, N, s, cyl) {
    const t = turb(N, u, v, 1.3 * s, 1.3 * s, 6, 2);
    const x = (cyl ? u * 2 * Math.max(1, Math.round(s)) : u * 0.9 * s) + v * 1.5 * s + t * 1.9;
    const vein = (1 - Math.abs(Math.sin(x * Math.PI))) ** 12;
    const fine = (1 - Math.abs(N(u, v, 5 * s, 5 * s, 7))) ** 30 * 0.45;
    const haze = (1 - Math.abs(Math.sin((x * 0.5 + t) * Math.PI))) ** 3 * 0.18;
    return [clamp01(vein + fine + haze), fbm(N, u, v, 2.5 * s, 2.5 * s, 4, 4) * 0.5 + 0.5];
  },
  granite(u, v, N, s) {
    const mott = fbm(N, u, v, 5 * s, 5 * s, 4, 1) * 0.5 + 0.5;
    const speck = N(u, v, 64 * s, 64 * s, 3) * 0.62 + N(u, v, 150 * s, 150 * s, 6) * 0.38;
    return [mott, speck * 0.5 + 0.5];
  },
  clouds(u, v, N, s) {
    const d = fbm(N, u, v, 2.3 * s, 2.3 * s, 6, 1) * 0.5 + 0.5;
    const d2 = fbm(N, u + 0.012, v + 0.02, 2.3 * s, 2.3 * s, 6, 1) * 0.5 + 0.5;
    return [smooth(0.47, 0.7, d), clamp01((d - d2) * 7 + 0.5)];
  },
  ocean(u, v, N, s) {
    const n1 = 1 - Math.abs(N(u, v, 6 * s, 6 * s, 1));
    const n2 = 1 - Math.abs(N(u, v, 10.5 * s, 10.5 * s, 2));
    const caustic = Math.max(n1 ** 12, n2 ** 16 * 0.8);
    return [caustic, fbm(N, u, v, 1.6 * s, 1.6 * s, 4, 5) * 0.5 + 0.5];
  },
  ice(u, v, N, s) {
    const frost = fbm(N, u, v, 3 * s, 3 * s, 5, 1) * 0.5 + 0.5;
    const cr = (1 - Math.abs(N(u, v, 3.5 * s, 3.5 * s, 2))) ** 34 + (1 - Math.abs(N(u, v, 8 * s, 8 * s, 3))) ** 44 * 0.7;
    return [clamp01(cr), frost];
  },
  slate(u, v, N, s, cyl) {
    const layers = (cyl ? fbm(N, u, v, 22 * s, 1.2 * s, 4, 1) : fbm(N, u, v, 1.2 * s, 22 * s, 4, 1)) * 0.5 + 0.5;
    return [layers, fbm(N, u, v, 4 * s, 4 * s, 3, 2) * 0.5 + 0.5];
  },
  paper(u, v, N, s) {
    const f = (fbm(N, u, v, 40 * s, 5 * s, 2, 1) + fbm(N, u, v, 5 * s, 40 * s, 2, 2)) * 0.25 + 0.5;
    return [f, fbm(N, u, v, 3 * s, 3 * s, 3, 3) * 0.5 + 0.5];
  },
  felt(u, v, N, s) {
    return [N(u, v, 170 * s, 170 * s, 1) * 0.5 + 0.5, fbm(N, u, v, 6 * s, 6 * s, 3, 2) * 0.5 + 0.5];
  },
  metal(u, v, N, s) {
    return [fbm(N, u, v, 2 * s, 190 * s, 3, 1) * 0.5 + 0.5, fbm(N, u, v, 3 * s, 3 * s, 2, 4) * 0.5 + 0.5];
  },
  pearl(u, v, N, s) { return [fbm(N, u, v, 3 * s, 3 * s, 3, 1) * 0.5 + 0.5, 0.5]; },
};

const patternCache = new Map();
function pattern(kind, size, scale, seed, cyl) {
  const key = `${kind}|${size}|${scale}|${seed}|${cyl ? 1 : 0}`;
  let p = patternCache.get(key);
  if (p) return p;
  const gen = GENERATORS[kind] || GENERATORS.solid;
  const N = sampler(makeNoise(seed), cyl);
  const a = new Float32Array(size * size);
  const b = new Float32Array(size * size);
  const inv = 1 / size;
  for (let y = 0; y < size; y++) {
    const v = y * inv;
    for (let x = 0; x < size; x++) {
      const r = gen(x * inv, v, N, scale, cyl);
      const i = y * size + x;
      a[i] = r[0];
      b[i] = r[1];
    }
  }
  p = { a, b, size };
  if (patternCache.size > 40) patternCache.delete(patternCache.keys().next().value);
  patternCache.set(key, p);
  return p;
}

export function hexToRgb(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const mixc = (c1, c2, t) => [c1[0] + (c2[0] - c1[0]) * t, c1[1] + (c2[1] - c1[1]) * t, c1[2] + (c2[2] - c1[2]) * t];
const scalec = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const lighten = (c, t) => mixc(c, [255, 255, 255], t);

/** Per-pixel colour rules for each kind. */
function shade(kind, a, b, C1, C2, v) {
  switch (kind) {
    case 'wood': return scalec(mixc(C1, C2, a), 0.9 + 0.2 * b);
    case 'marble': return mixc(scalec(C1, 0.94 + 0.1 * b), C2, a * 0.85);
    case 'granite': {
      let c = mixc(C1, C2, a * 0.28);
      if (b > 0.69) c = mixc(c, scalec(C2, 0.6), smooth(0.69, 0.8, b));
      else if (b < 0.29) c = mixc(c, lighten(C1, 0.45), smooth(0.29, 0.18, b));
      else if (b > 0.6 && b < 0.63) c = mixc(c, [C1[0] * 1.05, C1[1] * 0.92, C1[2] * 0.9], 0.6);
      return c;
    }
    case 'clouds': {
      const sky = lighten(C1, 0.14 * (1 - v));
      return scalec(mixc(sky, C2, a), a > 0 ? 0.9 + 0.18 * b : 1);
    }
    case 'ocean': return mixc(mixc(scalec(C1, 0.62), C1, b), C2, a * 0.7);
    case 'ice': return mixc(mixc(C1, C2, b * 0.55), [255, 255, 255], a * 0.75);
    case 'slate': return mixc(C1, C2, a * 0.62 + b * 0.25);
    case 'paper': return mixc(C1, C2, a * 0.45 + b * 0.25);
    case 'felt': return mixc(C1, C2, a * 0.32 + b * 0.25);
    case 'metal': return mixc(C1, C2, a * 0.55);
    case 'pearl': return mixc(C1, C2, a * 0.25);
    default: return mixc(C1, C2, a * 0.22);
  }
}

const canvasCache = new Map();

/**
 * Colourised surface tile.
 * @param {{kind:string,color:string,color2:string,scale?:number}} spec
 * @param {{size?:number, seed?:number, cylinder?:boolean}} opts cylinder=true makes it seamless horizontally (for lathe UVs)
 */
export function surfaceCanvas(spec, { size = 512, seed = 1, cylinder = false } = {}) {
  const kind = GENERATORS[spec.kind] ? spec.kind : 'solid';
  const scale = spec.scale || 1;
  const key = `${kind}|${spec.color}|${spec.color2}|${scale}|${size}|${seed}|${cylinder ? 1 : 0}`;
  const hit = canvasCache.get(key);
  if (hit) return hit;
  const p = pattern(kind, size, scale, seed, cylinder);
  const C1 = hexToRgb(spec.color);
  const C2 = hexToRgb(spec.color2 || spec.color);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const c = shade(kind, p.a[i], p.b[i], C1, C2, v);
      const o = i * 4;
      d[o] = c[0] > 255 ? 255 : c[0];
      d[o + 1] = c[1] > 255 ? 255 : c[1];
      d[o + 2] = c[2] > 255 ? 255 : c[2];
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  if (canvasCache.size > 48) canvasCache.delete(canvasCache.keys().next().value);
  canvasCache.set(key, canvas);
  return canvas;
}

/** Base roughness per material kind (before the theme's gloss setting). */
export const KIND_ROUGHNESS = {
  solid: 0.42, wood: 0.5, marble: 0.2, granite: 0.34, clouds: 0.6, ocean: 0.14, ice: 0.1, slate: 0.55,
  paper: 0.8, felt: 0.97, metal: 0.32, image: 0.45,
};

/** Kinds whose grain has a direction (only flip 180°, never rotate 90°). */
export const DIRECTIONAL = new Set(['wood', 'slate', 'metal', 'paper']);
/** Kinds that look like individually inlaid tiles. */
export const INLAID = new Set(['wood', 'marble', 'granite', 'slate', 'ice', 'metal']);

/** Soft radial gradient used for contact shadows and glows. */
export function radialCanvas(size = 128, stops = [[0, 'rgba(0,0,0,0.55)'], [0.55, 'rgba(0,0,0,0.18)'], [1, 'rgba(0,0,0,0)']]) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) g.addColorStop(o, col);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return c;
}

export function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${url}`));
    img.src = url;
  });
}

/** Draw an image "object-fit: cover" into a rect. */
export function drawCover(ctx, img, x, y, w, h) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const s = Math.max(w / iw, h / ih);
  const sw = w / s, sh = h / s;
  ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h);
}
