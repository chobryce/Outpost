// The homepage wordmark as real 3D glass: cut-crystal letters that bend and split (disperse) the
// board and sky behind them. They sit on the camera, exactly over the HTML <h1>, which stays in
// the page (transparent) for layout and screen readers. Hover tilts the letters toward the pointer
// with a highlight that follows it; a click sends a ripple through the glass.
import * as THREE from 'three';
import { Font } from 'three/addons/loaders/FontLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const DEPTH = 1.5; // camera-space distance: nearer than any board geometry ever gets
const THICK = 0.2; // letter thickness, em
const BEVEL = 0.05; // chamfer depth, em: one flat cut, so edges catch light like cut glass
const RIPPLE_S = 1.9;
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const approach = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

let fontPromise = null;
const loadFont = () => (fontPromise ??= fetch(new URL('./wordmark-font.json', import.meta.url))
  .then((r) => { if (!r.ok) throw new Error(`wordmark font: ${r.status}`); return r.json(); })
  .then((d) => new Font(d)));

const RIPPLE_GLSL = /* glsl */ `
uniform float uTime;
uniform vec3 uRip; // x, y in em; z = start time
float ripH(vec2 p) {
  float age = uTime - uRip.z;
  if (age < 0.0 || age > ${RIPPLE_S.toFixed(2)}) return 0.0;
  float x = distance(p, uRip.xy) - age * 2.4;
  return sin(x * 15.0) * exp(-x * x * 5.0) * exp(-age * 2.2);
}
`;

export class GlassWordmark {
  constructor(stage, el) {
    this.stage = stage;
    this.el = el;
    this.mesh = null;
    this.root = new THREE.Group(); // on the camera, over the HTML text
    this.pivot = new THREE.Group(); // tilts about the middle of the word
    this.inner = new THREE.Group(); // glyph space: em units, baseline at y = 0
    this.root.add(this.pivot);
    this.pivot.add(this.inner);
    this.uniforms = { uTime: { value: 0 }, uRip: { value: new THREE.Vector3(0, 0, -99) } };
    this.material = new THREE.MeshPhysicalMaterial({
      // Thick, dense crystal with a faint cool tint and the lightest frost: still clear, but the
      // letters read as solid glass over a busy board.
      color: '#ffffff', metalness: 0, roughness: 0.1,
      transmission: 1, thickness: 1.0, ior: 2.0, dispersion: 9,
      attenuationColor: '#bfdcff', attenuationDistance: 0.42,
      clearcoat: 1, clearcoatRoughness: 0.03, specularIntensity: 1,
      iridescence: 0.3, iridescenceIOR: 1.3, iridescenceThicknessMinimum: 220, iridescenceThicknessMaximum: 620,
      emissive: '#ffffff', emissiveIntensity: 0.03, envMapIntensity: 2.4,
    });
    this.material.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\n${RIPPLE_GLSL}`)
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
          {
            float e = 0.012;
            float h0 = ripH(position.xy);
            vec2 g = vec2(ripH(position.xy + vec2(e, 0.0)) - h0, ripH(position.xy + vec2(0.0, e)) - h0) / e;
            objectNormal = normalize(objectNormal - vec3(g * 0.07, 0.0) * max(objectNormal.z, 0.0));
          }`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed.z += ripH(position.xy) * 0.045;');
    };
    this.material.customProgramCacheKey = () => 'glass-wordmark';
    // One light, made once and kept in the scene: adding or removing lights recompiles every material.
    this.light = stage.wordmarkLight ??= new THREE.PointLight('#ffffff', 0, 0, 2);
    if (!stage.camera.parent) stage.scene.add(stage.camera);
    if (!this.light.parent) stage.camera.add(this.light);
    this.s = { rx: 0, ry: 0, tx: 0, ty: 0, hover: 0, flash: 0, lx: 0, ly: 0.3, plx: 0, ply: 0.3, born: 0, last: 0, inside: false };
    this.onMove = (e) => this._pointer(e);
    this.onLeave = () => { this.s.inside = false; this.stage._dirty = true; };
    this.onDown = (e) => this._click(e);
    for (const [ev, fn] of [['pointermove', this.onMove], ['pointerenter', this.onMove], ['pointerleave', this.onLeave], ['pointerdown', this.onDown]]) el.addEventListener(ev, fn);
    this.ro = new ResizeObserver(() => this.layout());
    this.built = this._build().catch((err) => { console.warn('Glass wordmark unavailable, keeping the plain one.', err); this.dispose(); });
  }

  async _build() {
    const font = await loadFont();
    await document.fonts?.ready;
    if (this.disposed) return;
    const m = this._measure();
    if (!m) return; // wrapped onto two lines: keep the HTML text
    // Space the letters from the font's own advances and the heading's letter-spacing, so the glass
    // is right even if the browser drew the (now invisible) heading in a fallback font.
    const data = font.data;
    const chars = [...m.text];
    if (chars.some((ch) => !data.glyphs[ch])) return; // a character the cut doesn't have
    let pen = 0;
    const placed = chars.map((ch) => { const x = pen; pen += data.glyphs[ch].ha / data.resolution + m.spacing; return { ch, x }; });
    const parts = [];
    placed.forEach(({ ch, x }) => {
      if (!ch.trim()) return;
      const g = new THREE.ExtrudeGeometry(font.generateShapes(ch, 1), {
        depth: THICK, curveSegments: 9, bevelEnabled: true, bevelThickness: BEVEL, bevelSize: BEVEL * 0.7, bevelSegments: 1,
      });
      g.translate(x, 0, -(THICK + BEVEL)); // the face toward the viewer sits at z = 0
      parts.push(g);
    });
    const geo = mergeGeometries(parts);
    for (const g of parts) g.dispose();
    if (!geo) return;
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    this.box = bb;
    this.center = new THREE.Vector3((bb.min.x + bb.max.x) / 2, (bb.min.y + bb.max.y) / 2, 0);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.renderOrder = 30;
    this.mesh.frustumCulled = false;
    this.inner.add(this.mesh);
    this.inner.position.set(-this.center.x, -this.center.y, 0);
    this.pivot.position.copy(this.center);
    this.stage.camera.add(this.root);
    this.inner.add(this.light);
    this.layout();
    this.ro.observe(this.el);
    // The hero slides up when it appears; measure again once it has landed.
    this.el.closest('.home-hero')?.addEventListener('animationend', () => this.layout(), { once: true });
    this.s.born = performance.now();
    this.s.last = this.s.born;
    this.el.classList.add('is-glass');
    this.stage._dirty = true;
  }

  /** Where the heading sits: its left edge, baseline, font size and letter-spacing. */
  _measure() {
    const node = [...this.el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE);
    if (!node || !node.length) return null;
    const fs = parseFloat(getComputedStyle(this.el).fontSize);
    const range = document.createRange();
    const rects = [];
    for (let i = 0; i < node.length; i++) {
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      rects.push(range.getBoundingClientRect());
    }
    if (rects.some((r) => Math.abs(r.top - rects[0].top) > fs * 0.4)) return null;
    const probe = document.createElement('span');
    probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    this.el.append(probe);
    const baseY = probe.getBoundingClientRect().bottom;
    probe.remove();
    const ls = parseFloat(getComputedStyle(this.el).letterSpacing);
    return { fs, x0: this.el.getBoundingClientRect().left, baseY, text: node.data, spacing: Number.isFinite(ls) ? ls / fs : 0 };
  }

  /** Put the glass exactly over the HTML text: same corner, same size. */
  layout() {
    if (!this.mesh || this.disposed) return;
    const m = this._measure();
    if (!m) return;
    this.m = m;
    const cr = this.stage.canvas.getBoundingClientRect();
    if (cr.width < 2 || cr.height < 2) return;
    const cam = this.stage.camera;
    cam.updateProjectionMatrix();
    const at = (x, y) => {
      const v = new THREE.Vector3(((x - cr.left) / cr.width) * 2 - 1, -(((y - cr.top) / cr.height) * 2 - 1), 0.5).applyMatrix4(cam.projectionMatrixInverse);
      return v.multiplyScalar(-DEPTH / v.z);
    };
    const a = at(m.x0, m.baseY);
    const em = a.distanceTo(at(m.x0 + m.fs, m.baseY));
    this.root.position.copy(a);
    this.root.scale.setScalar(em);
    this.em = em;
    this.light.distance = em * 4;
    this.stage._dirty = true;
  }

  _local(e) {
    const m = this.m;
    if (!m) return null;
    return { x: (e.clientX - m.x0) / m.fs, y: (m.baseY - e.clientY) / m.fs };
  }

  _inBox(p, pad = 0.12) {
    const b = this.box;
    return b && p.x > b.min.x - pad && p.x < b.max.x + pad && p.y > b.min.y - pad && p.y < b.max.y + pad;
  }

  _pointer(e) {
    const p = this._local(e);
    if (!p || !this.box) return;
    const s = this.s;
    s.inside = this._inBox(p);
    const b = this.box;
    s.tx = s.inside ? -clamp((p.y - this.center.y) / ((b.max.y - b.min.y) / 2), -1, 1) * 0.16 : 0;
    s.ty = s.inside ? clamp((p.x - this.center.x) / ((b.max.x - b.min.x) / 2), -1, 1) * 0.22 : 0;
    s.lx = p.x;
    s.ly = p.y;
    this.stage._dirty = true;
  }

  _click(e) {
    const p = this._local(e);
    if (!p || !this._inBox(p)) return;
    this.s.flash = 1;
    if (!reduceMotion()) this.uniforms.uRip.value.set(p.x, p.y, performance.now() / 1000);
    this.stage._dirty = true;
  }

  /** Advance animations. Returns true while something is still moving. */
  update(now) {
    if (!this.mesh || this.disposed) return false;
    const s = this.s;
    const dt = Math.min(0.05, (now - s.last) / 1000);
    s.last = now;
    const still = reduceMotion();
    const t = now / 1000;
    this.uniforms.uTime.value = t;
    // Rise in, like the line under it.
    const k = still ? 1 : clamp((now - s.born) / 750, 0, 1);
    const e = 1 - (1 - k) ** 3;
    this.pivot.position.set(this.center.x, this.center.y - (1 - e) * 0.22, 0);
    this.pivot.scale.setScalar(0.95 + 0.05 * e);
    // Tilt toward the pointer; a highlight glides after it.
    const tx = still ? 0 : s.tx;
    const ty = still ? 0 : s.ty;
    s.rx = approach(s.rx, s.inside ? tx : 0, 7, dt);
    s.ry = approach(s.ry, s.inside ? ty : 0, 7, dt);
    this.pivot.rotation.set(s.rx, s.ry, 0);
    s.hover = approach(s.hover, s.inside ? 1 : 0, 6, dt);
    s.flash = approach(s.flash, 0, 3.2, dt);
    s.plx = approach(s.plx, s.lx, 10, dt);
    s.ply = approach(s.ply, s.ly, 10, dt);
    this.light.position.set(s.plx, s.ply, 0.6);
    const em2 = (this.em || 0) ** 2;
    this.light.intensity = (3.2 * s.hover + 7 * s.flash) * em2;
    this.material.dispersion = 9 + 5 * s.hover + 9 * s.flash;
    const rippling = t - this.uniforms.uRip.value.z < RIPPLE_S;
    return k < 1 || rippling || Math.abs(s.rx - (s.inside ? tx : 0)) > 1e-4 || Math.abs(s.ry - (s.inside ? ty : 0)) > 1e-4
      || Math.abs(s.hover - (s.inside ? 1 : 0)) > 1e-3 || s.flash > 1e-3 || Math.abs(s.plx - s.lx) > 1e-3 || Math.abs(s.ply - s.ly) > 1e-3;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.ro.disconnect();
    for (const [ev, fn] of [['pointermove', this.onMove], ['pointerenter', this.onMove], ['pointerleave', this.onLeave], ['pointerdown', this.onDown]]) this.el.removeEventListener(ev, fn);
    this.el.classList.remove('is-glass');
    // Park the shared light (still in the scene, dark) so no material needs recompiling.
    this.light.intensity = 0;
    this.stage.camera.add(this.light);
    this.root.parent?.remove(this.root);
    this.mesh?.geometry.dispose();
    this.material.dispose();
    this.stage._dirty = true;
  }
}
