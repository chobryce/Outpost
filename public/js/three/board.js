// The board: playing surface, mitred frame with engraved coordinates, under-tray, side trays, and highlights.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { surfaceCanvas, KIND_ROUGHNESS, DIRECTIONAL, INLAID, loadImage, drawCover, radialCanvas, hexToRgb } from './textures.js';
import { canvasTexture, disposeMaterial } from './materials.js';

export const FILES = 'abcdefgh';
export const FRAME = 4.8; // half-width of the frame
const HOLE = 4.05; // half-width of the opening in the frame
export const TRAY_X = 5.32;

export const sqToXZ = (sq) => [sq.charCodeAt(0) - 97 - 3.5, 3.5 - (sq.charCodeAt(1) - 49)];
export function xzToSq(x, z) {
  const f = Math.floor(x + 4);
  const r = Math.floor(4 - z);
  return f < 0 || f > 7 || r < 0 || r > 7 ? null : FILES[f] + (r + 1);
}

function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const luminance = (hex) => { const [r, g, b] = hexToRgb(hex); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };

async function tileFor(spec, seed) {
  if (spec.kind === 'image' && spec.image) {
    try { return await loadImage(spec.image); } catch { /* fall back */ }
  }
  return surfaceCanvas(spec.kind === 'image' ? { ...spec, kind: 'solid' } : spec, { size: 512, seed });
}

/** 8×8 playing surface (2048²) + matching roughness map. */
async function squaresCanvases(theme) {
  const S = 2048;
  const q = S / 8;
  const b = theme.board;
  const color = document.createElement('canvas');
  color.width = color.height = S;
  const ctx = color.getContext('2d');
  const rough = document.createElement('canvas');
  rough.width = rough.height = 256;
  const rctx = rough.getContext('2d');
  const rand = seeded(1234);
  const gloss = b.gloss ?? 0.5;
  const roughOf = (kind) => Math.round(255 * Math.min(1, Math.max(0.04, (KIND_ROUGHNESS[kind] ?? 0.45) * (1.25 - gloss * 0.6))));

  if (b.fullImage) {
    let img = null;
    try { img = await loadImage(b.fullImage); } catch { /* ignore */ }
    if (img) drawCover(ctx, img, 0, 0, S, S);
    const k = b.fullImageChecker ?? 0.35;
    for (let f = 0; f < 8; f++) for (let r = 0; r < 8; r++) {
      const light = (f + r) % 2 === 1;
      ctx.fillStyle = light ? `rgba(255,255,255,${k * 0.22})` : `rgba(0,0,0,${k * 0.55})`;
      ctx.fillRect(f * q, (7 - r) * q, q, q);
    }
    rctx.fillStyle = `rgb(${roughOf('image')},${roughOf('image')},${roughOf('image')})`;
    rctx.fillRect(0, 0, 256, 256);
    return { color, rough };
  }

  const lightTile = await tileFor(b.light, 11);
  const darkTile = await tileFor(b.dark, 23);
  for (let f = 0; f < 8; f++) {
    for (let r = 0; r < 8; r++) {
      const light = (f + r) % 2 === 1;
      const spec = light ? b.light : b.dark;
      const tile = light ? lightTile : darkTile;
      const x = f * q;
      const y = (7 - r) * q;
      ctx.save();
      ctx.translate(x + q / 2, y + q / 2);
      const steps = DIRECTIONAL.has(spec.kind) ? (rand() < 0.5 ? 0 : 2) : Math.floor(rand() * 4);
      if (spec.kind !== 'image') ctx.rotate((steps * Math.PI) / 2);
      if (spec.kind === 'image') {
        drawCover(ctx, tile, -q / 2, -q / 2, q, q);
      } else {
        const tw = tile.width;
        const crop = tw / 2;
        const sx = rand() * (tw - crop);
        const sy = rand() * (tw - crop);
        ctx.drawImage(tile, sx, sy, crop, crop, -q / 2, -q / 2, q, q);
      }
      ctx.restore();
      const rv = roughOf(spec.kind);
      rctx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rctx.fillRect(f * 32, (7 - r) * 32, 32, 32);
    }
  }
  // Inlay seams between individually cut squares.
  if (INLAID.has(b.light.kind) || INLAID.has(b.dark.kind)) {
    ctx.lineWidth = 2;
    for (let i = 1; i < 8; i++) {
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath(); ctx.moveTo(i * q, 0); ctx.lineTo(i * q, S); ctx.moveTo(0, i * q); ctx.lineTo(S, i * q); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.beginPath(); ctx.moveTo(i * q + 2, 0); ctx.lineTo(i * q + 2, S); ctx.moveTo(0, i * q + 2); ctx.lineTo(S, i * q + 2); ctx.stroke();
    }
  }
  return { color, rough };
}

/** Frame top: four mitred strips with grain along each side, a thin inlay line, and engraved coordinates. */
function frameCanvas(theme, showCoords, font) {
  const S = 2048;
  const u = S / (FRAME * 2); // px per world unit
  const W = (x) => (x + FRAME) * u;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  const fr = theme.board.frame;
  const tile = surfaceCanvas(fr, { size: 512, seed: 31 });
  const outer = 0;
  const inner = W(-HOLE);
  const sides = [
    { pts: [[outer, outer], [S, outer], [S - inner, inner], [inner, inner]], rot: 0 },
    { pts: [[outer, S], [S, S], [S - inner, S - inner], [inner, S - inner]], rot: 0 },
    { pts: [[outer, outer], [inner, inner], [inner, S - inner], [outer, S]], rot: Math.PI / 2 },
    { pts: [[S, outer], [S - inner, inner], [S - inner, S - inner], [S, S]], rot: Math.PI / 2 },
  ];
  for (const sd of sides) {
    ctx.save();
    ctx.beginPath();
    sd.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.clip();
    ctx.translate(S / 2, S / 2);
    ctx.rotate(sd.rot);
    ctx.drawImage(tile, -S * 0.75, -S * 0.75, S * 1.5, S * 1.5);
    ctx.restore();
  }
  // mitre joints
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(inner, inner); ctx.moveTo(S, 0); ctx.lineTo(S - inner, inner);
  ctx.moveTo(0, S); ctx.lineTo(inner, S - inner); ctx.moveTo(S, S); ctx.lineTo(S - inner, S - inner);
  ctx.stroke();
  // inlay line just outside the squares
  const inl = W(-HOLE - 0.09);
  ctx.strokeStyle = theme.board.coordColor;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = u * 0.025;
  ctx.strokeRect(inl, inl, S - 2 * inl, S - 2 * inl);
  ctx.globalAlpha = 1;

  if (showCoords) {
    const mid = (FRAME + HOLE) / 2 + 0.03;
    ctx.fillStyle = theme.board.coordColor;
    ctx.font = `600 ${Math.round(u * 0.3)}px ${font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const engrave = (text, x, z, rot) => {
      ctx.save();
      ctx.translate(W(x), W(z));
      ctx.rotate(rot);
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = 'rgba(0,0,0,1)';
      ctx.fillText(text, 0, u * 0.012);
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = theme.board.coordColor;
      ctx.fillText(text, 0, 0);
      ctx.restore();
    };
    for (let i = 0; i < 8; i++) {
      const fx = i - 3.5;
      engrave(FILES[i], fx, mid, 0); // white's side
      engrave(FILES[i], fx, -mid, Math.PI); // black's side
      const rz = 3.5 - i;
      engrave(String(i + 1), -mid, rz, 0);
      engrave(String(i + 1), mid, rz, Math.PI);
    }
  }
  return c;
}

export class Board3D {
  constructor() {
    this.group = new THREE.Group();
    this.highlights = new THREE.Group();
    this.group.add(this.highlights);
    this.meshes = {};
    this.built = false;
    this.font = '"Archivo Variable", Archivo, system-ui, sans-serif';
    this.darkSquares = false;
    this._buildStatic();
    this._buildHighlights();
  }

  _buildStatic() {
    // Squares
    const sq = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshPhysicalMaterial());
    sq.rotation.x = -Math.PI / 2;
    sq.receiveShadow = true;
    // Frame ring
    const shape = new THREE.Shape();
    const R = 0.14;
    const F = FRAME;
    shape.moveTo(-F + R, -F);
    shape.lineTo(F - R, -F); shape.quadraticCurveTo(F, -F, F, -F + R);
    shape.lineTo(F, F - R); shape.quadraticCurveTo(F, F, F - R, F);
    shape.lineTo(-F + R, F); shape.quadraticCurveTo(-F, F, -F, F - R);
    shape.lineTo(-F, -F + R); shape.quadraticCurveTo(-F, -F, -F + R, -F);
    const hole = new THREE.Path();
    hole.moveTo(-HOLE, -HOLE); hole.lineTo(-HOLE, HOLE); hole.lineTo(HOLE, HOLE); hole.lineTo(HOLE, -HOLE); hole.lineTo(-HOLE, -HOLE);
    shape.holes.push(hole);
    const frameGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.38, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.035, bevelSegments: 4, curveSegments: 10 });
    frameGeo.rotateX(-Math.PI / 2);
    frameGeo.translate(0, -0.37, 0);
    const frame = new THREE.Mesh(frameGeo, [new THREE.MeshPhysicalMaterial(), new THREE.MeshPhysicalMaterial()]);
    frame.castShadow = true;
    frame.receiveShadow = true;
    // Bed under the squares (shows as a dark groove between squares and frame)
    const bed = new THREE.Mesh(new THREE.BoxGeometry(HOLE * 2, 0.34, HOLE * 2), new THREE.MeshStandardMaterial({ color: '#0d0b0a', roughness: 0.9 }));
    bed.position.y = -0.18;
    bed.receiveShadow = true;
    // Side trays for captured pieces
    const trayGeo = new RoundedBoxGeometry(1.08, 0.3, 4.75, 3, 0.05);
    const trays = [-1, 1].map((s) => {
      const t = new THREE.Mesh(trayGeo, frame.material[1]);
      t.position.set(s * TRAY_X, -0.2, s * 2.3);
      t.castShadow = true;
      t.receiveShadow = true;
      return t;
    });
    this.meshes = { sq, frame, bed, trays };
    this.group.add(sq, frame, bed, ...trays);
  }

  _buildHighlights() {
    const mk = (geo, color, opacity, blending = THREE.NormalBlending, map = null) => {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending, map, toneMapped: false }));
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 2;
      m.visible = false;
      this.highlights.add(m);
      return m;
    };
    const plane = new THREE.PlaneGeometry(1, 1);
    this.hl = {
      last: [mk(plane, '#f2c94c', 0.42), mk(plane, '#f2c94c', 0.42)],
      premove: [mk(plane, '#5b8cff', 0.42), mk(plane, '#5b8cff', 0.42)],
      selected: mk(plane, '#5fd0ff', 0.4),
      hover: mk(new THREE.RingGeometry(0.42, 0.5, 4, 1, Math.PI / 4), '#ffffff', 0.7),
      check: mk(new THREE.PlaneGeometry(1.6, 1.6), '#ff3b2f', 0.95, THREE.AdditiveBlending, canvasTexture(radialCanvas(128, [[0, 'rgba(255,255,255,1)'], [0.4, 'rgba(255,255,255,0.55)'], [1, 'rgba(255,255,255,0)']]), { srgb: false })),
    };
    this.dotGeo = new THREE.CircleGeometry(0.15, 32);
    this.ringGeo = new THREE.RingGeometry(0.4, 0.48, 48);
    this.dotMat = new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.32, depthWrite: false, toneMapped: false });
    this.dots = [];
  }

  /** Apply a theme (async: textures may need images to load). */
  async apply(theme, { coords = true } = {}) {
    try { await document.fonts?.load?.(`600 40px ${this.font}`); } catch { /* fall back to system font */ }
    const b = theme.board;
    const gloss = b.gloss ?? 0.5;
    const { color, rough } = await squaresCanvases(theme);
    const sqm = this.meshes.sq.material;
    disposeMaterial(sqm);
    const sqMat = new THREE.MeshPhysicalMaterial({
      map: canvasTexture(color),
      roughnessMap: canvasTexture(rough, { srgb: false }),
      roughness: 1,
      clearcoat: gloss,
      clearcoatRoughness: 0.06 + (1 - gloss) * 0.3,
    });
    this.meshes.sq.material = sqMat;

    const metal = b.frame.kind === 'metal';
    const [topOld, sideOld] = this.meshes.frame.material;
    disposeMaterial(topOld);
    disposeMaterial(sideOld);
    const frameTex = canvasTexture(frameCanvas(theme, coords, this.font));
    frameTex.repeat.set(1 / (FRAME * 2), 1 / (FRAME * 2));
    frameTex.offset.set(0.5, 0.5);
    const common = {
      roughness: metal ? 0.32 : (KIND_ROUGHNESS[b.frame.kind] ?? 0.5) * (1.2 - gloss * 0.5),
      metalness: metal ? 0.9 : 0,
      clearcoat: metal ? 0.2 : gloss * 0.8,
      clearcoatRoughness: 0.12,
    };
    const top = new THREE.MeshPhysicalMaterial({ map: frameTex, ...common });
    const sideTex = canvasTexture(surfaceCanvas(b.frame, { size: 512, seed: 37, cylinder: true }), { wrap: true, repeat: [0.22, 0.6] });
    const side = new THREE.MeshPhysicalMaterial({ map: sideTex, ...common });
    this.meshes.frame.material = [top, side];
    for (const t of this.meshes.trays) t.material = side;

    // Move hints must read on this board.
    const lum = b.fullImage ? 0.5 : (luminance(b.light.color) + luminance(b.dark.color)) / 2;
    this.darkSquares = luminance(b.dark.color) < 0.22;
    this.dotMat.color.set(lum < 0.42 || this.darkSquares ? '#ffffff' : '#000000');
    this.dotMat.opacity = lum < 0.42 || this.darkSquares ? 0.45 : 0.3;
    this.built = true;
  }

  place(mesh, sq, y = 0.004) {
    const [x, z] = sqToXZ(sq);
    mesh.position.set(x, y, z);
    mesh.visible = true;
  }

  setLastMove(from, to) {
    const [a, b] = this.hl.last;
    if (!(from && to)) { a.visible = b.visible = false; return; }
    for (const [m, sq] of [[a, from], [b, to]]) {
      const dark = (sq.charCodeAt(0) - 97 + sq.charCodeAt(1) - 49) % 2 === 0;
      // Additive gold brightens dark squares without turning them muddy; tint light squares.
      m.material.blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending;
      m.material.color.set(dark ? '#7d6a45' : '#f2c94c');
      m.material.opacity = dark ? 0.85 : 0.42;
      this.place(m, sq);
    }
  }

  setPremove(from, to) {
    const [a, b] = this.hl.premove;
    if (from && to) { this.place(a, from, 0.005); this.place(b, to, 0.005); } else { a.visible = b.visible = false; }
  }

  setSelected(sq) { if (sq) this.place(this.hl.selected, sq, 0.006); else this.hl.selected.visible = false; }
  setHover(sq) { if (sq) this.place(this.hl.hover, sq, 0.008); else this.hl.hover.visible = false; }
  setCheck(sq) { if (sq) this.place(this.hl.check, sq, 0.007); else this.hl.check.visible = false; }

  /** Legal-move hints: dots on empty squares, rings on captures. */
  setDests(dests, occupied) {
    for (const d of this.dots) this.highlights.remove(d);
    this.dots = [];
    for (const sq of dests || []) {
      const m = new THREE.Mesh(occupied(sq) ? this.ringGeo : this.dotGeo, this.dotMat);
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 3;
      this.place(m, sq, 0.009);
      this.highlights.add(m);
      this.dots.push(m);
    }
  }

  pulse(t) {
    const c = this.hl.check;
    if (c.visible) c.material.opacity = 0.65 + 0.3 * Math.sin(t * 5);
  }
}
