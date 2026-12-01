// The 3D stage: renderer, camera, board, pieces, animation, picking and drag-and-drop.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Environment } from './environment.js';
import { Board3D, sqToXZ, xzToSq, TRAY_X, FILES } from './board.js';
import { pieceGeometries } from './pieces.js';
import { pieceMaterial, disposeMaterial, setMaxAnisotropy, canvasTexture } from './materials.js';
import { radialCanvas } from './textures.js';
import { flatPieceTexture, FLAT_SIZE } from './flat-pieces.js';
import { GlassWordmark } from './wordmark.js';

const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const ease = {
  inOut: (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2),
  out: (k) => 1 - (1 - k) ** 3,
};
const ANIM_MS = { none: 0, fast: 130, normal: 230, slow: 380 };
const VALUE = { q: 9, r: 5, b: 3, n: 3, p: 1, k: 0 };
const START_COUNT = { p: 8, n: 2, b: 2, r: 2, q: 1, k: 1 };
const POLAR_3D = 0.68; // a little more from above than eye level: crowns, crosses and mitres stay visible over the pawns

export class Stage {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.opts = opts;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    setMaxAnisotropy(Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 400);
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.08, enablePan: false, minPolarAngle: 0, maxPolarAngle: 1.22, rotateSpeed: 0.6, zoomSpeed: 0.7 });
    this.controls.target.set(0, 0, 0);
    // The right button belongs to annotations: never let it (or Shift/Ctrl + right-drag) move the camera.
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: null };
    this.controls.addEventListener('change', () => { this._dirty = true; });

    this.env = new Environment(this.renderer, this.scene);
    this.board = new Board3D();
    this.scene.add(this.board.group);
    this.piecesGroup = new THREE.Group();
    this.scene.add(this.piecesGroup);

    this.geos = pieceGeometries();
    this.mats = { w: new THREE.MeshPhysicalMaterial({ color: '#eee' }), b: new THREE.MeshPhysicalMaterial({ color: '#222' }) };
    this.blobGeo = new THREE.PlaneGeometry(1, 1);
    this.blobMat = new THREE.MeshBasicMaterial({ map: canvasTexture(radialCanvas(128), { srgb: false }), transparent: true, depthWrite: false, opacity: 0.75, toneMapped: false });
    // Top-down (2D) view: flat icons replace the 3D pieces, which all look like round tops from above.
    this.flatGeo = new THREE.PlaneGeometry(FLAT_SIZE, FLAT_SIZE);
    this.flatMats = new Map();

    this.pieces = new Map(); // square -> group
    this.trays = { w: [], b: [] }; // captured pieces shown beside the board, keyed by the capturing side
    this.tweens = [];
    this.orientation = 'w';
    this.cameraMode = '3d';
    this.inset = { right: 0, top: 0, bottom: 0 };
    this.options = { coords: true, showLegal: true, highlightLast: true, animation: 'normal', pieceSet: 'outpost' };
    this.interaction = { enabled: false, color: null, turn: 'w', dests: new Map(), premove: false };
    this.selected = null;
    this.press = null;
    this.premove = null;
    this.lastMove = null;
    this.idle = false;
    // Right-click annotations (chess.com style): marked squares and arrows, local to this screen.
    this.annot = { squares: new Map(), arrows: new Map() };
    this.rpress = null;
    this.timer = new THREE.Timer();
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.frameTimes = [];
    this.themeToken = 0;

    this._bindPointer();
    this._resize = this._resize.bind(this);
    this.ro = new ResizeObserver(this._resize);
    this.ro.observe(canvas.parentElement);
    this._resize();
    this.setCamera({ animate: false });
    this.renderer.setAnimationLoop(() => this._frame());
  }

  // ---- theme & options --------------------------------------------------------------------------

  async setTheme(theme) {
    const token = ++this.themeToken;
    const e = this.env.set(theme.env?.kind || 'study');
    this.chrome = e.chrome;
    await this.board.apply(theme, { coords: this.options.coords });
    if (token !== this.themeToken) return;
    for (const c of ['w', 'b']) {
      const old = this.mats[c];
      const m = pieceMaterial(c === 'w' ? theme.pieces.white : theme.pieces.black);
      this.mats[c] = m;
      this.piecesGroup.traverse((o) => { if (o.isMesh && o.userData.color === c && !o.userData.flat) o.material = m; });
      disposeMaterial(old);
    }
    this.theme = theme;
    this.piecesGroup.traverse((o) => { if (o.userData.flat) o.material = this._flatMat(o.userData.type, o.userData.color); });
    this.opts.onThemeApplied?.(e);
  }

  setOptions(o) {
    const coordsChanged = 'coords' in o && o.coords !== this.options.coords;
    const setChanged = 'pieceSet' in o && o.pieceSet !== this.options.pieceSet;
    Object.assign(this.options, o);
    if (coordsChanged && this.theme) this.board.apply(this.theme, { coords: this.options.coords });
    if (setChanged) {
      this.piecesGroup.traverse((m) => { if (m.userData.flat) m.material = this._flatMat(m.userData.type, m.userData.color); });
      this._dirty = true;
    }
    this._refreshHighlights();
  }

  // ---- layout & camera ---------------------------------------------------------------------------

  /** Pixels of the canvas covered by UI (the board is centred in what's left). */
  setInset(inset) {
    this.inset = { right: 0, top: 0, bottom: 0, ...inset };
    this._resize();
  }

  _resize() {
    this._dirty = true;
    const el = this.canvas.parentElement;
    const w = Math.max(1, el.clientWidth);
    const h = Math.max(1, el.clientHeight);
    this.renderer.setSize(w, h, false);
    this.size = { w, h };
    const { right, top, bottom } = this.inset;
    const portrait = (w - right) / Math.max(1, h - top - bottom) < 0.95;
    if (portrait !== this.portrait) {
      this.portrait = portrait;
      for (const t of this.board.meshes.trays) t.visible = !portrait;
      for (const c of ['w', 'b']) for (const g of this.trays[c]) g.visible = !portrait;
    }
    const fw = w + right;
    const fh = h + Math.abs(top - bottom);
    this.camera.aspect = fw / fh;
    if (right || top || bottom) this.camera.setViewOffset(fw, fh, right, top > bottom ? 0 : bottom - top, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.setCamera({ animate: false, keepAngle: true });
    this.wordmark?.layout();
  }

  /** Smallest camera distance at which the whole board (frame, trays, tall pieces) fits the free area. */
  _fitDistance(polar, theta = this.orientation === 'w' ? 0 : Math.PI) {
    const { w, h } = this.size;
    const m = Math.min(w, h) * 0.045;
    const box = { x0: m, x1: w - this.inset.right - m, y0: this.inset.top + m, y1: h - this.inset.bottom - m };
    if (box.x1 - box.x0 < 50 || box.y1 - box.y0 < 50) return 18;
    const cam = this.camera.clone();
    const pts = [];
    const halfX = this.portrait ? 4.9 : TRAY_X + 0.55;
    for (const x of [-halfX, halfX]) for (const z of [-4.9, 4.9]) for (const y of [-0.4, 1.45]) pts.push(new THREE.Vector3(x, y, z));
    const v = new THREE.Vector3();
    const fits = (r) => {
      cam.position.setFromSpherical(new THREE.Spherical(r, Math.max(0.0001, polar), theta));
      cam.lookAt(0, 0, 0);
      cam.updateMatrixWorld();
      for (const p of pts) {
        v.copy(p).project(cam);
        const px = (v.x * 0.5 + 0.5) * w;
        const py = (-v.y * 0.5 + 0.5) * h;
        if (v.z > 1 || px < box.x0 || px > box.x1 || py < box.y0 || py > box.y1) return false;
      }
      return true;
    };
    let lo = 4, hi = 80;
    for (let i = 0; i < 22; i++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
    return hi;
  }

  setOrientation(color, { animate = true } = {}) {
    if (color === this.orientation) return;
    this.orientation = color;
    this.setCamera({ animate });
  }

  setCameraMode(mode, { animate = true } = {}) {
    this.cameraMode = mode;
    // 2D is a fixed, flat board like the big sites': no tilting it by accident.
    this.controls.enableRotate = mode !== 'top';
    for (const g of this.piecesGroup.children) this._applyPieceMode(g);
    this._dirty = true;
    this.setCamera({ animate });
  }

  get flatPieces() { return this.cameraMode === 'top'; }

  _applyPieceMode(g) {
    const flat = this.flatPieces;
    if (g.userData.mesh) g.userData.mesh.visible = !flat;
    if (g.userData.flat) g.userData.flat.visible = flat;
    this.blobMat.visible = !flat;
  }

  _flatMat(type, color) {
    const spec = color === 'w' ? this.theme?.pieces?.white : this.theme?.pieces?.black;
    const fill = spec?.color || (color === 'w' ? '#f4f1ea' : '#2b2a2e');
    const set = this.options.pieceSet || 'outpost';
    const key = `${set}${type}${color}${fill}`;
    if (!this.flatMats.has(key)) {
      this.flatMats.set(key, new THREE.MeshBasicMaterial({ map: flatPieceTexture(type, fill, set), transparent: true, depthWrite: false, toneMapped: false }));
    }
    return this.flatMats.get(key);
  }

  /** Keep every flat icon upright on screen, whichever way the piece group itself is turned. */
  _uprightFlats() {
    const c = this.camera.position;
    const t = this.controls.target;
    const theta = Math.atan2(c.x - t.x, c.z - t.z);
    for (const g of this.piecesGroup.children) {
      const f = g.userData.flat;
      if (f) f.rotation.y = theta - g.rotation.y;
    }
  }

  resetView() { this.setCamera({ animate: true }); }

  setCamera({ animate = true, keepAngle = false } = {}) {
    const polar = this.cameraMode === 'top' ? 0.0001 : this.portrait ? 0.56 : POLAR_3D;
    const cur = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
    const target = { phi: polar, theta: this.orientation === 'w' ? 0 : Math.PI };
    if (keepAngle && cur.radius > 0.1) {
      // A resize mid-flight retargets the running camera move instead of fighting it.
      if (this.camTarget && this.cameraTween) { this.camTarget.r = this._fitDistance(this.camTarget.phi, this.camTarget.theta); this._limits(this.camTarget.r); return; }
      target.phi = cur.phi;
      target.theta = cur.theta;
    }
    target.r = this._fitDistance(target.phi, target.theta);
    this._limits(target.r);
    this.camTarget = target;
    if (!animate || reduceMotion() || cur.radius < 0.1) {
      this.cameraTween = false;
      this.tweens = this.tweens.filter((t) => t.obj !== 'camera');
      this._placeCamera(target);
      return;
    }
    let dTheta = target.theta - cur.theta;
    dTheta = ((dTheta + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    const from = { r: cur.radius, phi: cur.phi, theta: cur.theta };
    this.cameraTween = true;
    this.tweens = this.tweens.filter((t) => t.obj !== 'camera');
    const tw = this._tween(900, ease.inOut, (k) => {
      const t = this.camTarget;
      this._placeCamera({ r: from.r + (t.r - from.r) * k, phi: from.phi + (t.phi - from.phi) * k, theta: from.theta + dTheta * k });
    }, () => { this.cameraTween = false; });
    tw.obj = 'camera';
  }

  _limits(r) {
    this.controls.minDistance = r * 0.55;
    this.controls.maxDistance = r * 1.6;
  }

  _placeCamera({ r, phi, theta }) {
    const s = new THREE.Spherical(r, Math.max(0.0001, phi), theta);
    this.camera.position.setFromSpherical(s).add(this.controls.target);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
  }

  /** The homepage's glass wordmark, laid over the given <h1>; null removes it. */
  setWordmark(el) {
    this.wordmark?.dispose();
    this.wordmark = el ? new GlassWordmark(this, el) : null;
  }

  /** Lobby/login mode: slow orbit and a demo game. */
  setIdle(on) {
    this.idle = on;
    if (on) this.clearMarks();
    this.controls.autoRotate = on && !reduceMotion();
    this.controls.autoRotateSpeed = 0.35;
    this.controls.enableZoom = !on;
    if (!on) this.interaction.enabled = this.interaction.enabled && true;
  }

  // ---- pieces ------------------------------------------------------------------------------------

  _makePiece(type, color) {
    const g = new THREE.Group();
    const mesh = new THREE.Mesh(this.geos[type], this.mats[color]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { color, type };
    g.add(mesh);
    const blob = new THREE.Mesh(this.blobGeo, this.blobMat);
    blob.rotation.x = -Math.PI / 2;
    const s = type === 'p' ? 0.82 : 0.98;
    blob.scale.set(s, s, 1);
    blob.position.y = 0.004;
    blob.renderOrder = 1;
    g.add(blob);
    const flat = new THREE.Mesh(this.flatGeo, this._flatMat(type, color));
    flat.rotation.order = 'YXZ'; // world = turn to face the viewer, then lie flat
    flat.rotation.x = -Math.PI / 2;
    flat.position.y = 0.03;
    flat.renderOrder = 3;
    flat.userData = { color, type, flat: true };
    g.add(flat);
    g.userData = { type, color, mesh, blob, flat };
    this._applyPieceMode(g);
    return g;
  }

  _orientPiece(g, sq) {
    if (g.userData.type !== 'n') { g.rotation.y = g.userData.color === 'w' ? 0 : Math.PI; return; }
    const left = sq.charCodeAt(0) - 97 < 4;
    const a = THREE.MathUtils.degToRad(62);
    g.rotation.y = g.userData.color === 'w' ? (left ? Math.PI / 2 - a : Math.PI / 2 + a) : (left ? -(Math.PI / 2 - a) : -(Math.PI / 2 + a));
  }

  _put(g, sq) {
    const [x, z] = sqToXZ(sq);
    g.position.set(x, 0, z);
    g.userData.square = sq;
    g.userData.blob.position.y = 0.004;
    this._orientPiece(g, sq);
  }

  /** Instantly show a position. board = chess.js board() (rank 8 first). */
  setPosition(board, { turn = 'w', check = null, lastMove = null } = {}) {
    this._dirty = true;
    const key = board.map((row) => row.map((p) => (p ? p.color + p.type : '-')).join('')).join('/');
    if (key !== this._posKey) { this._posKey = key; this.clearMarks(); }
    const want = new Map();
    board.forEach((row, ri) => row.forEach((p, fi) => { if (p) want.set(FILES[fi] + (8 - ri), p); }));
    for (const [sq, g] of [...this.pieces]) {
      const p = want.get(sq);
      if (p && p.type === g.userData.type && p.color === g.userData.color) { want.delete(sq); continue; }
      this.piecesGroup.remove(g);
      this.pieces.delete(sq);
    }
    for (const [sq, p] of want) {
      const g = this._makePiece(p.type, p.color);
      this._put(g, sq);
      this.piecesGroup.add(g);
      this.pieces.set(sq, g);
    }
    for (const g of this.pieces.values()) { g.scale.setScalar(1); g.position.y = 0; }
    this.interaction.turn = turn;
    this.check = check;
    this.lastMove = lastMove;
    this._syncTrays(board);
    this._refreshHighlights();
  }

  /** Captured pieces = starting material minus what is on the board. */
  _syncTrays(board) {
    const count = { w: {}, b: {} };
    for (const row of board) for (const p of row) if (p) count[p.color][p.type] = (count[p.color][p.type] || 0) + 1;
    for (const capturer of ['w', 'b']) {
      const victim = capturer === 'w' ? 'b' : 'w';
      const missing = [];
      for (const t of ['q', 'r', 'b', 'n', 'p']) {
        const n = Math.max(0, START_COUNT[t] - (count[victim][t] || 0));
        for (let i = 0; i < n; i++) missing.push(t);
      }
      const tray = this.trays[capturer];
      while (tray.length > missing.length) this.piecesGroup.remove(tray.pop());
      missing.forEach((t, i) => {
        let g = tray[i];
        if (!g || g.userData.type !== t) {
          if (g) this.piecesGroup.remove(g);
          g = this._makePiece(t, victim);
          g.userData.blob.visible = false;
          g.visible = !this.portrait;
          tray[i] = g;
          this.piecesGroup.add(g);
        }
        this._placeInTray(g, capturer, i);
      });
    }
  }

  _trayPos(capturer, i) {
    const row = Math.floor(i / 8);
    const col = i % 8;
    const sgn = capturer === 'w' ? 1 : -1;
    const x = sgn * (TRAY_X + (row ? -0.22 : 0.22));
    const z = sgn * (4.3 - col * 0.5 - row * 0.25);
    return new THREE.Vector3(x, -0.05, z);
  }

  _placeInTray(g, capturer, i) {
    g.position.copy(this._trayPos(capturer, i));
    g.scale.setScalar(0.6);
    g.rotation.y = capturer === 'w' ? Math.PI / 2 : -Math.PI / 2;
  }

  /**
   * Animate a chess.js verbose move. Returns a promise that resolves when the animation ends.
   * opts.instant: piece was dragged there already.
   */
  playMove(m, { instant = false, after = null } = {}) {
    this.clearMarks();
    const dur = instant ? 0 : this._animMs();
    const g = this.pieces.get(m.from);
    if (!g) { if (after) this.setPosition(after.board, after); return Promise.resolve(); }
    const capSq = m.flags.includes('e') ? m.to[0] + m.from[1] : m.flags.includes('c') ? m.to : null;
    const victim = capSq ? this.pieces.get(capSq) : null;
    this.pieces.delete(m.from);
    if (victim) {
      this.pieces.delete(capSq);
      const capturer = m.color;
      const slot = this._trayPos(capturer, this.trays[capturer].length);
      this.trays[capturer].push(victim);
      victim.userData.blob.visible = false;
      if (this.portrait) setTimeout(() => { victim.visible = false; }, Math.max(dur, 1) * 1.25);
      this._fly(victim, slot, Math.max(dur, 1) * 1.25, 0.9, () => { victim.scale.setScalar(0.6); victim.rotation.y = capturer === 'w' ? Math.PI / 2 : -Math.PI / 2; }, 0.6);
    }
    this.pieces.set(m.to, g);
    const [x, z] = sqToXZ(m.to);
    const done = new Promise((resolve) => {
      this._fly(g, new THREE.Vector3(x, 0, z), dur, m.piece === 'n' ? 0.55 : 0.18, () => {
        g.userData.square = m.to;
        this._orientPiece(g, m.to);
        if (m.promotion) this._promote(g, m.promotion);
        resolve();
      });
    });
    if (m.flags.includes('k') || m.flags.includes('q')) {
      const rank = m.from[1];
      const [rf, rt] = m.flags.includes('k') ? ['h' + rank, 'f' + rank] : ['a' + rank, 'd' + rank];
      const rook = this.pieces.get(rf);
      if (rook) {
        this.pieces.delete(rf);
        this.pieces.set(rt, rook);
        const [rx, rz] = sqToXZ(rt);
        this._fly(rook, new THREE.Vector3(rx, 0, rz), dur * 1.1, 0.3, () => { rook.userData.square = rt; });
      }
    }
    this.lastMove = [m.from, m.to];
    if (after) { this.interaction.turn = after.turn; this.check = after.check; }
    this._clearSelection();
    this._refreshHighlights();
    return done;
  }

  _promote(g, type) {
    const mesh = g.userData.mesh;
    mesh.geometry = this.geos[type];
    g.userData.type = type;
    mesh.userData.type = type;
    g.userData.flat.userData.type = type;
    g.userData.flat.material = this._flatMat(type, g.userData.color);
    this._tween(260, ease.out, (k) => g.scale.setScalar(0.7 + 0.3 * k));
  }

  _fly(g, to, dur, lift, done, scaleTo = null) {
    const from = g.position.clone();
    const s0 = g.scale.x;
    if (dur <= 0) {
      g.position.copy(to);
      if (scaleTo) g.scale.setScalar(scaleTo);
      done?.();
      return;
    }
    g.userData.animating = true;
    this.tweens = this.tweens.filter((t) => t.obj !== g);
    const tw = this._tween(dur, ease.inOut, (k) => {
      g.position.lerpVectors(from, to, k);
      g.position.y = from.y + (to.y - from.y) * k + Math.sin(Math.PI * k) * lift;
      g.userData.blob.position.y = 0.004 - g.position.y;
      g.userData.blob.material.opacity = 0.75;
      if (scaleTo) g.scale.setScalar(s0 + (scaleTo - s0) * k);
    }, () => {
      g.userData.animating = false;
      g.userData.blob.position.y = 0.004;
      done?.();
    });
    tw.obj = g;
  }

  _animMs() { return reduceMotion() ? Math.min(90, ANIM_MS[this.options.animation]) : ANIM_MS[this.options.animation] ?? 230; }

  // ---- highlights & interaction -----------------------------------------------------------------

  /**
   * @param {{enabled:boolean, color:'w'|'b'|'both'|null, turn:'w'|'b', dests:Map<string,string[]>, premove:boolean}} s
   */
  setInteraction(s) {
    this._dirty = true;
    Object.assign(this.interaction, s);
    if (!this.interaction.enabled) this._clearSelection();
    else if (this.selected && !this._canSelect(this.pieces.get(this.selected))) this._clearSelection();
    else if (this.selected) this._showDests(this.selected);
  }

  setPremove(pm) {
    this._dirty = true;
    this.premove = pm;
    this.board.setPremove(pm?.from, pm?.to);
  }

  setCheck(sq) { this.check = sq; this._refreshHighlights(); }
  setLastMove(lm) { this.lastMove = lm; this._refreshHighlights(); }

  _refreshHighlights() {
    this._dirty = true;
    const lm = this.options.highlightLast ? this.lastMove : null;
    this.board.setLastMove(lm?.[0], lm?.[1]);
    this.board.setCheck(this.check || null);
    this.board.setPremove(this.premove?.from, this.premove?.to);
  }

  _canSelect(g) {
    if (!g || !this.interaction.enabled) return false;
    const { color, turn, premove } = this.interaction;
    const pc = g.userData.color;
    if (color === 'both') return pc === turn;
    if (pc !== color) return false;
    return pc === turn || premove;
  }

  _destsFor(sq) {
    const g = this.pieces.get(sq);
    if (!g) return [];
    if (g.userData.color === this.interaction.turn) return this.interaction.dests.get(sq) || [];
    return premoveDests(sq, g.userData, this.pieces);
  }

  _showDests(sq) {
    const d = this.options.showLegal ? this._destsFor(sq) : [];
    this.board.setDests(d, (s) => this.pieces.has(s));
  }

  _select(sq) {
    this.selected = sq;
    this.board.setSelected(sq);
    this._showDests(sq);
    const g = this.pieces.get(sq);
    if (g && !g.userData.animating) this._tween(120, ease.out, (k) => { if (!this.press?.dragging) g.position.y = 0.1 * k; });
  }

  _clearSelection() {
    if (this.selected) {
      const g = this.pieces.get(this.selected);
      if (g && !g.userData.animating && !this.press?.dragging) g.position.y = 0;
    }
    this.selected = null;
    this.board.setSelected(null);
    this.board.setDests([]);
    this.board.setHover(null);
  }

  _pick(e) {
    const r = this.canvas.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const part = this.flatPieces ? 'flat' : 'mesh';
    const meshes = [];
    for (const g of this.pieces.values()) meshes.push(g.userData[part]);
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    let pieceSq = null;
    if (hit) for (const [sq, g] of this.pieces) if (g.userData[part] === hit.object) pieceSq = sq;
    return { pieceSq, boardSq: this._squareAt(0) };
  }

  _squareAt(y) {
    const p = new THREE.Vector3();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y);
    if (!this.raycaster.ray.intersectPlane(plane, p)) return null;
    return { sq: xzToSq(p.x, p.z), point: p };
  }

  _emitMove(from, to, dragged) {
    const premove = this.pieces.get(from)?.userData.color !== this.interaction.turn;
    this._clearSelection();
    this.opts.onUserMove?.(from, to, { premove, dragged });
  }

  _bindPointer() {
    const host = this.canvas.parentElement;
    host.addEventListener('pointerdown', (e) => this._down(e), { capture: true });
    window.addEventListener('pointermove', (e) => this._move(e));
    window.addEventListener('pointerup', (e) => this._up(e));
    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.premove) this.opts.onCancelPremove?.();
      this._clearSelection();
    });
  }

  // ---- annotations -----------------------------------------------------------------------------

  /** chess.com colours: plain = red square / orange arrow; Shift green, Ctrl or Cmd blue, Alt yellow. */
  _markColor(e, kind) {
    if (e.shiftKey) return '#8fc93a';
    if (e.ctrlKey || e.metaKey) return '#3fa0e0';
    if (e.altKey) return '#f2c230';
    return kind === 'sq' ? '#e8553f' : '#ffa500';
  }

  _drawMarks() {
    const squares = [...this.annot.squares].map(([sq, color]) => ({ sq, color }));
    const arrows = [...this.annot.arrows.values()];
    const p = this.rpress;
    if (p?.to && p.to !== p.from) arrows.push({ from: p.from, to: p.to, color: p.arrowColor });
    this.board.setMarks(squares, arrows);
    this._dirty = true;
  }

  clearMarks() {
    if (!this.annot.squares.size && !this.annot.arrows.size && !this.rpress) return;
    this.annot.squares.clear();
    this.annot.arrows.clear();
    if (this.rpress) this.controls.enabled = true;
    this.rpress = null;
    this._drawMarks();
  }

  _rightDown(e) {
    if (this.idle) return;
    this._pick(e);
    const sq = this._squareAt(0)?.sq;
    if (!sq) return;
    this.rpress = { from: sq, to: sq, pointerId: e.pointerId, sqColor: this._markColor(e, 'sq'), arrowColor: this._markColor(e, 'arrow') };
    this.controls.enabled = false;
  }

  _rightMove(e) {
    this._pick(e);
    const sq = this._squareAt(0)?.sq || null;
    if (sq !== this.rpress.to) { this.rpress.to = sq; this._drawMarks(); }
  }

  _rightUp() {
    const p = this.rpress;
    this.rpress = null;
    this.controls.enabled = true;
    if (!p.to || p.to === p.from) {
      // Same colour again removes the mark; another colour replaces it.
      if (this.annot.squares.get(p.from) === p.sqColor) this.annot.squares.delete(p.from);
      else this.annot.squares.set(p.from, p.sqColor);
    } else {
      const key = `${p.from}${p.to}`;
      if (this.annot.arrows.get(key)?.color === p.arrowColor) this.annot.arrows.delete(key);
      else this.annot.arrows.set(key, { from: p.from, to: p.to, color: p.arrowColor });
    }
    this._drawMarks();
  }

  _down(e) {
    if (e.target !== this.canvas) return;
    if (e.button === 2) { this._rightDown(e); return; }
    if (e.button === 0) this.clearMarks(); // a left click wipes the drawing, as on chess.com
    if (e.button !== 0 || !this.interaction.enabled) return;
    const { pieceSq, boardSq } = this._pick(e);
    const target = pieceSq || boardSq?.sq;
    if (this.selected && target && target !== this.selected && this._destsFor(this.selected).includes(target)
        && !(pieceSq && this._canSelect(this.pieces.get(pieceSq)) && this.pieces.get(pieceSq).userData.color === this.pieces.get(this.selected).userData.color)) {
      this.controls.enabled = false;
      this._emitMove(this.selected, target, false);
      return;
    }
    const sq = pieceSq && this._canSelect(this.pieces.get(pieceSq)) ? pieceSq : boardSq?.sq && this._canSelect(this.pieces.get(boardSq.sq)) ? boardSq.sq : null;
    if (sq) {
      this.controls.enabled = false;
      const wasSelected = this.selected === sq;
      if (!wasSelected) { this._clearSelection(); this._select(sq); }
      this.press = { sq, x: e.clientX, y: e.clientY, wasSelected, dragging: false, pointerId: e.pointerId };
      return;
    }
    if (this.selected) this._clearSelection();
    if (this.premove) this.opts.onCancelPremove?.();
  }

  _move(e) {
    if (this.rpress && e.pointerId === this.rpress.pointerId) { this._rightMove(e); return; }
    if (this.press) this._dirty = true;
    if (!this.press) {
      if (e.target === this.canvas && this.interaction.enabled && e.pointerType === 'mouse') {
        const { pieceSq } = this._pick(e);
        this.canvas.style.cursor = pieceSq && this._canSelect(this.pieces.get(pieceSq)) ? 'grab' : '';
      }
      return;
    }
    if (e.pointerId !== this.press.pointerId) return;
    const dx = e.clientX - this.press.x;
    const dy = e.clientY - this.press.y;
    if (!this.press.dragging && dx * dx + dy * dy < 36) return;
    this.press.dragging = true;
    this.canvas.style.cursor = 'grabbing';
    const g = this.pieces.get(this.press.sq);
    if (!g) return;
    this._pick(e);
    const hover = this._squareAt(0);
    const lifted = this._squareAt(0.45);
    if (lifted) g.position.set(lifted.point.x, 0.45, lifted.point.z);
    g.userData.blob.position.y = 0.004 - g.position.y;
    const t = hover?.sq;
    this.board.setHover(t && this._destsFor(this.press.sq).includes(t) ? t : null);
  }

  _up(e) {
    if (this.rpress && e.pointerId === this.rpress.pointerId) { this._rightUp(); return; }
    const press = this.press;
    this.press = null;
    this.controls.enabled = true;
    if (!press || e.pointerId !== press.pointerId) return;
    this.canvas.style.cursor = '';
    const g = this.pieces.get(press.sq);
    if (press.dragging) {
      this._pick(e);
      const t = this._squareAt(0)?.sq;
      this.board.setHover(null);
      if (t && t !== press.sq && this._destsFor(press.sq).includes(t)) {
        if (g) { const [x, z] = sqToXZ(t); g.position.set(x, 0, z); g.userData.blob.position.y = 0.004; }
        this._emitMove(press.sq, t, true);
        if (g && this.pieces.get(press.sq) === g) this._fly(g, new THREE.Vector3(...this._sqVec(press.sq)), 140, 0.05, null);
        return;
      }
      if (g) this._fly(g, new THREE.Vector3(...this._sqVec(press.sq)), 160, 0.05, null);
      return;
    }
    if (press.wasSelected) this._clearSelection();
  }

  _sqVec(sq) { const [x, z] = sqToXZ(sq); return [x, 0, z]; }

  /** Put a dragged piece back if the controller rejected the move. */
  snapBack(sq) {
    const g = this.pieces.get(sq);
    if (g) this._fly(g, new THREE.Vector3(...this._sqVec(sq)), 140, 0.05, null);
  }

  // ---- loop --------------------------------------------------------------------------------------

  _tween(dur, fn, update, done) {
    const t = { t0: performance.now(), dur, fn, update, done };
    this.tweens.push(t);
    if (dur <= 0) { update(1); done?.(); this.tweens.pop(); }
    return t;
  }

  _frame() {
    const now = performance.now();
    if (document.hidden) return;
    if (this.tweens.length) {
      for (const t of [...this.tweens]) {
        const k = Math.min(1, (now - t.t0) / t.dur);
        t.update(t.fn(k));
        if (k >= 1) { this.tweens.splice(this.tweens.indexOf(t), 1); t.done?.(); }
      }
    }
    this.timer.update(); const el = this.timer.getElapsed();
    this.controls.update();
    const wordmarkBusy = this.wordmark?.update(now);
    // Render on demand: animations, camera motion and interaction get every frame; a still board
    // only redraws ~15 times a second for the drifting sky. Saves a lot of battery.
    const busy = this.tweens.length || this.idle || this._dirty || this.press || this.board.hl.check.visible || wordmarkBusy;
    if (!busy && now - (this._lastRender || 0) < 66) return;
    this._dirty = false;
    this._lastRender = now;
    this.env.update(el);
    this.board.pulse(el);
    if (this.flatPieces) this._uprightFlats();
    this.renderer.render(this.scene, this.camera);
    if (busy) this._adapt(now); else this._last = null;
  }

  invalidate() { this._dirty = true; }

  /** Drop resolution if the GPU struggles (keeps 60fps feel on laptops/phones). */
  _adapt(now) {
    const ft = this.frameTimes;
    if (this._last) ft.push(now - this._last);
    this._last = now;
    if (ft.length < 90) return;
    const avg = ft.reduce((a, b) => a + b, 0) / ft.length;
    ft.length = 0;
    if (document.hidden) return;
    if (avg > 34 && this.dpr > 1) {
      this.dpr = Math.max(1, this.dpr - 0.25);
      this.renderer.setPixelRatio(this.dpr);
      this._resize();
    }
  }

  async snapshot() {
    this.renderer.render(this.scene, this.camera);
    return this.canvas.toDataURL('image/png');
  }
}

/** Squares a piece could reach on an empty-ish board (used for premoves). */
export function premoveDests(sq, { type, color }, pieces) {
  const f = sq.charCodeAt(0) - 97;
  const r = sq.charCodeAt(1) - 49;
  const out = [];
  const add = (ff, rr) => {
    if (ff < 0 || ff > 7 || rr < 0 || rr > 7) return;
    const s = FILES[ff] + (rr + 1);
    const occ = pieces.get(s);
    if (occ && occ.userData.color === color) return;
    out.push(s);
  };
  const ray = (df, dr) => { for (let i = 1; i < 8; i++) add(f + df * i, r + dr * i); };
  if (type === 'p') {
    const dir = color === 'w' ? 1 : -1;
    add(f, r + dir);
    if ((color === 'w' && r === 1) || (color === 'b' && r === 6)) add(f, r + 2 * dir);
    add(f - 1, r + dir);
    add(f + 1, r + dir);
  } else if (type === 'n') {
    for (const [a, b] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]) add(f + a, r + b);
  } else if (type === 'k') {
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (a || b) add(f + a, r + b);
    const home = color === 'w' ? 0 : 7;
    if (f === 4 && r === home) { add(6, home); add(2, home); }
  } else {
    if (type !== 'b') { ray(1, 0); ray(-1, 0); ray(0, 1); ray(0, -1); }
    if (type !== 'r') { ray(1, 1); ray(1, -1); ray(-1, 1); ray(-1, -1); }
  }
  return out;
}
