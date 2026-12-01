// Procedural Staunton-style chess pieces: lathe profiles + an extruded, sculpted knight.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const DEG = Math.PI / 180;

// ---- profile helpers ---------------------------------------------------------------------------

function spline(ctrl, n) {
  const c = new THREE.CatmullRomCurve3(ctrl.map(([r, y]) => new THREE.Vector3(r, y, 0)), false, 'centripetal');
  return c.getPoints(n).map((p) => [Math.max(0, p.x), p.y]);
}

function arc(cx, cy, rad, a0, a1, n) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const a = (a0 + ((a1 - a0) * i) / n) * DEG;
    out.push([Math.max(0, cx + rad * Math.cos(a)), cy + rad * Math.sin(a)]);
  }
  return out;
}

/** Join segments, dropping duplicated joint points. */
function join(...segs) {
  const out = [];
  for (const s of segs) {
    for (const p of s) {
      const last = out[out.length - 1];
      if (last && Math.abs(last[0] - p[0]) < 1e-5 && Math.abs(last[1] - p[1]) < 1e-5) continue;
      out.push(p);
    }
  }
  return out;
}

/** Shared turned base: felt pad, rounded foot, a bead and a cove that flows into the stem. */
function base(R, stemR, stemY) {
  return join(
    [[0, 0], [R - 0.014, 0]],
    arc(R - 0.014, 0.014, 0.014, -90, 0, 5),
    [[R, 0.034]],
    arc(R - 0.012, 0.034, 0.012, 0, 90, 5),
    [[R - 0.028, 0.046]],
    arc(R - 0.03, 0.064, 0.018, -90, 90, 9),
    [[R - 0.052, 0.082]],
    spline([[R - 0.052, 0.082], [R * 0.74, 0.096], [stemR * 1.22, 0.128], [stemR * 1.06, 0.158], [stemR, stemY]], 18),
  );
}

/** The flat collar disc under each head (rounded outer edge). */
function collar(r, y, R, h) {
  const e = h * 0.32;
  return join(
    [[r, y]],
    spline([[r, y], [r + (R - r) * 0.45, y + h * 0.12], [R - e, y + h * 0.5 - e]], 6),
    arc(R - e, y + h * 0.5, e, -90, 90, 8),
    spline([[R - e, y + h * 0.5 + e], [r + (R - r) * 0.4, y + h * 0.88], [r * 0.96, y + h]], 6),
  );
}

function lathe(points, segments = 72) {
  return new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), segments);
}

/** Recompute smooth normals after vertex edits, repairing the lathe seam and the poles. */
function fixLatheNormals(geo, nPoints, segments) {
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal;
  const pos = geo.attributes.position;
  for (let j = 0; j < nPoints; j++) {
    const a = j;
    const b = segments * nPoints + j;
    const x = nrm.getX(a) + nrm.getX(b), y = nrm.getY(a) + nrm.getY(b), z = nrm.getZ(a) + nrm.getZ(b);
    const l = Math.hypot(x, y, z) || 1;
    nrm.setXYZ(a, x / l, y / l, z / l);
    nrm.setXYZ(b, x / l, y / l, z / l);
  }
  for (let i = 0; i < pos.count; i++) {
    if (Math.hypot(pos.getX(i), pos.getZ(i)) < 1e-4) nrm.setXYZ(i, 0, pos.getY(i) > 0.3 ? 1 : -1, 0);
  }
  nrm.needsUpdate = true;
}

function prep(g) {
  const ng = g.index ? g.toNonIndexed() : g;
  if (!ng.attributes.uv) ng.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(ng.attributes.position.count * 2), 2));
  for (const k of Object.keys(ng.attributes)) if (!['position', 'normal', 'uv'].includes(k)) ng.deleteAttribute(k);
  return ng;
}

function merge(parts) {
  const g = mergeGeometries(parts.map(prep), false);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

function sphere(r, x, y, z, w = 24, h = 16) {
  const g = new THREE.SphereGeometry(r, w, h);
  g.translate(x, y, z);
  return g;
}

// ---- pieces -------------------------------------------------------------------------------------

function pawn() {
  const pts = join(
    base(0.285, 0.118, 0.2),
    spline([[0.118, 0.2], [0.106, 0.27], [0.098, 0.33], [0.094, 0.36]], 10),
    collar(0.094, 0.36, 0.172, 0.07),
    spline([[0.09, 0.43], [0.088, 0.447], [0.078, 0.466]], 3),
    arc(0, 0.555, 0.112, -50, 90, 18),
  );
  return lathe(pts);
}

function rook() {
  const top = 0.66;
  const pts = join(
    base(0.325, 0.19, 0.2),
    spline([[0.19, 0.2], [0.182, 0.32], [0.176, 0.45], [0.178, 0.5]], 10),
    collar(0.178, 0.5, 0.242, 0.07),
    spline([[0.171, 0.57], [0.174, 0.59], [0.2, 0.615], [0.236, 0.635], [0.252, top - 0.012]], 8),
    arc(0.24, top - 0.012, 0.012, 0, 90, 3),
    [[0.2, top], [0.198, top - 0.03], [0, top - 0.03]],
  );
  const body = lathe(pts);
  const merlons = [];
  const n = 5;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = a0 + ((Math.PI * 2) / n) * 0.62;
    const sh = new THREE.Shape();
    sh.absarc(0, 0, 0.252, a0, a1, false);
    sh.absarc(0, 0, 0.2, a1, a0, true);
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2, curveSegments: 10 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, top - 0.004, 0);
    merlons.push(g);
  }
  return merge([body, ...merlons]);
}

function bishop() {
  const SEG = 160;
  // A tall, pointed mitre: from any angle it reads as a bishop, never as a big pawn.
  const mitre = join(
    spline([[0.1, 0.655], [0.118, 0.69], [0.142, 0.745], [0.149, 0.795], [0.138, 0.855], [0.106, 0.91], [0.062, 0.956], [0.028, 0.982]], 80),
  );
  const pts = join(
    base(0.31, 0.16, 0.2),
    spline([[0.16, 0.2], [0.135, 0.32], [0.112, 0.46], [0.104, 0.55]], 12),
    collar(0.104, 0.55, 0.178, 0.08),
    [[0.1, 0.645]],
    mitre,
    [[0.022, 0.996]],
    arc(0, 1.034, 0.046, -55, 90, 12),
  );
  const g = lathe(pts, SEG);
  // Carve the mitre slit: push vertices near a tilted plane inward on the front half.
  const pos = g.attributes.position;
  const n = new THREE.Vector3(0, Math.cos(38 * DEG), Math.sin(38 * DEG)).normalize();
  const c = new THREE.Vector3(0, 0.81, 0);
  const halfW = 0.021;
  const depth = 0.09;
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    if (p.y < 0.68 || p.y > 0.95) continue;
    const d = p.clone().sub(c).dot(n);
    if (Math.abs(d) > halfW) continue;
    const front = THREE.MathUtils.smoothstep(p.x, -0.035, 0.03);
    if (front <= 0) continue;
    const r = Math.hypot(p.x, p.z);
    if (r < 1e-4) continue;
    const k = 1 - (d / halfW) ** 6;
    const nr = Math.max(0.012, r - depth * k * front);
    pos.setXYZ(i, (p.x / r) * nr, p.y, (p.z / r) * nr);
  }
  fixLatheNormals(g, pts.length, SEG);
  // Turn the slit to face the bishop's own player (white looks from +z; black pieces are turned round).
  g.rotateY(-Math.PI / 2);
  return g;
}

function queen() {
  const rimY = 0.955;
  const pts = join(
    base(0.345, 0.2, 0.21),
    spline([[0.2, 0.21], [0.162, 0.38], [0.134, 0.58], [0.126, 0.7]], 14),
    collar(0.126, 0.7, 0.2, 0.09),
    spline([[0.124, 0.81], [0.14, 0.85], [0.17, 0.9], [0.2, 0.94], [0.212, rimY]], 12),
    arc(0.2, rimY, 0.012, 0, 90, 3),
    spline([[0.2, rimY + 0.012], [0.16, rimY + 0.006], [0.12, rimY + 0.012]], 4),
    arc(0, rimY - 0.04, 0.125, 72, 90, 6),
  );
  const parts = [lathe(pts)];
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    parts.push(sphere(0.028, Math.cos(a) * 0.196, rimY + 0.024, Math.sin(a) * 0.196, 16, 12));
  }
  parts.push(sphere(0.05, 0, rimY + 0.13, 0));
  const neck = lathe([[0, rimY + 0.07], [0.04, rimY + 0.075], [0.026, rimY + 0.095], [0.024, rimY + 0.11], [0, rimY + 0.115]], 32);
  parts.push(neck);
  return merge(parts);
}

function king() {
  const rimY = 1.0;
  const pts = join(
    base(0.36, 0.21, 0.21),
    spline([[0.21, 0.21], [0.172, 0.4], [0.142, 0.62], [0.134, 0.74]], 14),
    collar(0.134, 0.74, 0.215, 0.095),
    spline([[0.132, 0.855], [0.15, 0.9], [0.18, 0.95], [0.205, 0.985], [0.212, rimY]], 12),
    arc(0.2, rimY, 0.012, 0, 90, 3),
    spline([[0.2, rimY + 0.012], [0.17, rimY + 0.03], [0.12, rimY + 0.06], [0.07, rimY + 0.075]], 8),
    [[0.05, rimY + 0.08], [0.045, rimY + 0.1], [0.062, rimY + 0.105], [0.06, rimY + 0.115], [0, rimY + 0.115]],
  );
  const parts = [lathe(pts)];
  const v = new RoundedBoxGeometry(0.068, 0.25, 0.068, 3, 0.016);
  v.translate(0, rimY + 0.225, 0);
  const h = new RoundedBoxGeometry(0.19, 0.064, 0.068, 3, 0.016);
  h.translate(0, rimY + 0.255, 0);
  parts.push(v, h);
  return merge(parts);
}

function knight() {
  const baseH = 0.2;
  const pts = join(
    base(0.32, 0.25, 0.15),
    spline([[0.25, 0.15], [0.245, 0.175], [0.235, baseH]], 4),
    [[0, baseH]],
  );
  const parts = [lathe(pts)];

  // Head silhouette (nose toward +x), extruded then sculpted.
  const s = new THREE.Shape();
  s.moveTo(-0.19, 0.0);
  s.bezierCurveTo(-0.235, 0.17, -0.215, 0.35, -0.14, 0.495); // back of the neck
  s.bezierCurveTo(-0.115, 0.545, -0.09, 0.585, -0.07, 0.61); // poll
  s.bezierCurveTo(-0.062, 0.66, -0.05, 0.71, -0.035, 0.75); // back of ear
  s.bezierCurveTo(-0.018, 0.715, -0.006, 0.685, 0.004, 0.655); // ear front
  s.bezierCurveTo(0.03, 0.648, 0.05, 0.635, 0.07, 0.615); // brow
  s.bezierCurveTo(0.13, 0.56, 0.2, 0.49, 0.252, 0.425); // long face
  s.bezierCurveTo(0.282, 0.388, 0.3, 0.35, 0.292, 0.318); // nose
  s.bezierCurveTo(0.285, 0.292, 0.268, 0.281, 0.246, 0.283); // mouth
  s.bezierCurveTo(0.226, 0.285, 0.212, 0.276, 0.2, 0.268); // chin
  s.bezierCurveTo(0.17, 0.252, 0.13, 0.262, 0.1, 0.292); // jaw line
  s.bezierCurveTo(0.075, 0.312, 0.052, 0.3, 0.048, 0.268); // cheek into throat
  s.bezierCurveTo(0.044, 0.235, 0.07, 0.19, 0.11, 0.14); // throat
  s.bezierCurveTo(0.15, 0.09, 0.185, 0.05, 0.185, 0.0); // chest
  s.lineTo(-0.19, 0.0);
  const depth = 0.19;
  let head = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.022, bevelSegments: 8, curveSegments: 36 });
  head.translate(0, 0, -depth / 2);
  head.deleteAttribute('normal');
  head.deleteAttribute('uv');
  head = mergeVertices(head, 1e-4);
  const pos = head.attributes.position;
  const ss = THREE.MathUtils.smoothstep;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    let f = 1;
    f *= 1 - 0.42 * ss(x, 0.08, 0.29); // narrow muzzle
    f *= 1 - 0.3 * ss(y, 0.55, 0.75); // narrow brow & ears
    f *= 1 + 0.2 * (1 - ss(y, 0.0, 0.25)); // broad chest
    f *= 1 - 0.25 * (1 - ss(x, -0.2, -0.06)) * ss(y, 0.2, 0.6); // slimmer back of the neck
    // cheeks: bulge the jaw area outward
    const cheek = Math.exp(-(((x - 0.07) / 0.09) ** 2 + ((y - 0.37) / 0.09) ** 2));
    f *= 1 + 0.18 * cheek;
    // round the cross-section: pull the outermost layer in near the top edge of the face
    const zz = z * f;
    pos.setZ(i, zz);
    // Taper the ears to points: squeeze x near the ear tip
    if (y > 0.66) pos.setX(i, -0.035 + (x + 0.035) * (1 - 0.5 * ss(y, 0.66, 0.75)));
  }
  head.computeVertexNormals();
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) { uv[i * 2] = pos.getX(i) * 1.6 + 0.5; uv[i * 2 + 1] = pos.getY(i) * 1.3; }
  head.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  head.translate(-0.02, baseH - 0.012, 0);
  parts.push(head);

  // Mane: a serrated crest down the back of the neck.
  const m = new THREE.Shape();
  const crest = [];
  const curve = new THREE.CubicBezierCurve(new THREE.Vector2(-0.2, 0.04), new THREE.Vector2(-0.255, 0.2), new THREE.Vector2(-0.23, 0.38), new THREE.Vector2(-0.09, 0.6));
  const steps = 60;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const pt = curve.getPoint(t);
    const tan = curve.getTangent(t);
    const out = 0.012 + 0.01 * Math.sin(t * Math.PI * 14) * Math.sin(t * Math.PI);
    crest.push(new THREE.Vector2(pt.x - tan.y * out, pt.y + tan.x * out));
  }
  m.moveTo(crest[0].x, crest[0].y);
  for (const p of crest.slice(1)) m.lineTo(p.x, p.y);
  m.lineTo(-0.06, 0.56);
  m.bezierCurveTo(-0.16, 0.4, -0.19, 0.22, -0.155, 0.04);
  m.lineTo(-0.2, 0.04);
  const mane = new THREE.ExtrudeGeometry(m, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.024, bevelSize: 0.012, bevelSegments: 4, curveSegments: 12 });
  mane.translate(-0.02, baseH - 0.012, -0.02);
  parts.push(mane);

  // Eyes
  for (const z of [0.083, -0.083]) parts.push(sphere(0.019, 0.118, baseH + 0.5, z, 14, 10));
  // Nostrils
  for (const z of [0.045, -0.045]) parts.push(sphere(0.014, 0.272, baseH + 0.335, z, 10, 8));
  return merge(parts);
}

const BUILDERS = { p: pawn, r: rook, n: knight, b: bishop, q: queen, k: king };
let cache = null;

/** Pieces are drawn a little larger than a real set's proportions so they read well on screen. */
const PIECE_SCALE = 1.08;

/** Geometries for all six piece types (built once, shared by every mesh). */
export function pieceGeometries() {
  if (!cache) {
    cache = {};
    for (const [t, fn] of Object.entries(BUILDERS)) {
      const g = fn();
      g.scale(PIECE_SCALE, PIECE_SCALE, PIECE_SCALE);
      g.computeBoundingBox();
      g.computeBoundingSphere();
      cache[t] = g;
    }
  }
  return cache;
}

export const PIECE_HEIGHT = Object.fromEntries(Object.entries({ p: 0.67, r: 0.74, n: 0.95, b: 1.08, q: 1.18, k: 1.33 }).map(([k, v]) => [k, +(v * PIECE_SCALE).toFixed(3)]));
