// Scene surroundings: a procedural sky dome (gradient / sea of clouds over the ocean / stars),
// an optional table, the light rig and the reflection map.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { surfaceCanvas, radialCanvas } from './textures.js';
import { canvasTexture } from './materials.js';

const SKY_VERT = /* glsl */`
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const SKY_FRAG = /* glsl */`
uniform int uMode;            // 0 gradient room, 1 clouds over ocean, 2 open sea, 3 night
uniform vec3 uZenith, uHorizon, uNadir, uSun, uSunDir, uCloud, uCloudShadow, uDeep, uShallow;
uniform float uTime, uCover;
varying vec3 vWorld;

float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }

void main() {
  vec3 d = normalize(vWorld - cameraPosition);
  float y = d.y;
  vec3 sky = mix(uHorizon, uZenith, pow(smoothstep(0.0, 1.0, max(y, 0.0)), 0.55));
  float sd = max(dot(d, normalize(uSunDir)), 0.0);
  sky += uSun * (pow(sd, 800.0) * 5.0 + pow(sd, 9.0) * 0.22);
  vec3 col;
  if (uMode == 3) {
    col = y > 0.0 ? sky : mix(uHorizon, uNadir, smoothstep(0.0, 0.35, -y));
    vec3 sp = floor(d * 380.0);
    float st = step(0.9965, hash(sp)) * smoothstep(-0.05, 0.3, y);
    col += vec3(0.9, 0.95, 1.0) * st * (0.5 + 0.5 * sin(uTime * 2.0 + hash(sp + 3.0) * 30.0));
  } else if (uMode == 0 || y >= 0.0) {
    col = y >= 0.0 ? sky : mix(uHorizon, uNadir, smoothstep(0.0, 0.45, -y));
  } else {
    float ny = max(-y, 0.002);
    vec3 po = cameraPosition + d * ((cameraPosition.y + 60.0) / ny);
    float w = fbm(vec3(po.xz * 0.045, uTime * 0.06));
    float w2 = fbm(vec3(po.xz * 0.11 + 9.0, uTime * 0.09));
    vec3 sea = mix(uDeep, uShallow, smoothstep(0.25, 0.8, w));
    vec3 n = normalize(vec3((w - 0.5) * 0.9, 1.0, (w2 - 0.5) * 0.9));
    float glint = pow(max(dot(reflect(d, n), normalize(uSunDir)), 0.0), 90.0);
    sea += uSun * glint * 1.4;
    col = sea;
    if (uMode == 1) {
      vec3 pc = cameraPosition + d * ((cameraPosition.y + 16.0) / ny);
      float c = fbm(vec3(pc.xz * 0.028 + vec2(uTime * 0.006, uTime * 0.002), uTime * 0.012));
      float cover = smoothstep(0.62 - uCover * 0.24, 0.8 - uCover * 0.2, c);
      float lit = smoothstep(0.5, 0.86, c);
      vec3 cloud = mix(uCloudShadow, uCloud, lit);
      col = mix(sea, cloud, cover);
    }
    col = mix(col, uHorizon, exp(-ny * 7.0));
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export const ENVIRONMENTS = {
  study: {
    mode: 0, zenith: '#1a120d', horizon: '#3b2a1e', nadir: '#0d0907',
    key: ['#ffe1bd', 3.1, [4.5, 10, 5.5]], hemi: ['#ffd8ab', '#1a1008', 0.32], rim: ['#ffcf9a', 0.9, [-7, 5, -7]],
    reflections: 'room', envIntensity: 0.5, table: { kind: 'wood', color: '#2c1a10', color2: '#120904', gloss: 0.35 }, chrome: 'dark',
  },
  studio: {
    mode: 0, zenith: '#2a2e34', horizon: '#3d424a', nadir: '#111316',
    key: ['#ffffff', 2.7, [5, 10, 4]], hemi: ['#e2ebf7', '#15171a', 0.38], rim: ['#d0e2ff', 0.75, [-7, 6, -7]],
    reflections: 'room', envIntensity: 0.75, table: { kind: 'felt', color: '#1e2024', color2: '#16171a', gloss: 0 }, chrome: 'dark',
  },
  sky: {
    mode: 1, zenith: '#2c74c4', horizon: '#d4ebfc', nadir: '#2b6a9b', sun: '#fff1d6', sunDir: [0.35, 0.78, -0.5],
    cloud: '#ffffff', cloudShadow: '#9fbedb', deep: '#0a3a62', shallow: '#1d6fa3', cover: 0.62,
    key: ['#fff7ea', 3.0, [4, 11, 3]], hemi: ['#d2ebff', '#3b6f99', 0.75], rim: ['#c2e2ff', 0.6, [-7, 6, -8]],
    reflections: 'sky', envIntensity: 0.9, table: null, chrome: 'light',
  },
  sunset: {
    mode: 1, zenith: '#2a2a60', horizon: '#ffb28a', nadir: '#2a2448', sun: '#ffcf98', sunDir: [-0.55, 0.16, -0.82],
    cloud: '#ffd2bb', cloudShadow: '#7b5b88', deep: '#1c1a3c', shallow: '#4c3f70', cover: 0.4,
    key: ['#ffd2a8', 2.7, [-4, 10, 6]], hemi: ['#ffbca2', '#2a2550', 0.55], rim: ['#ff9e78', 1.4, [-7, 4, -9]],
    reflections: 'sky', envIntensity: 0.85, table: null, chrome: 'light',
  },
  night: {
    mode: 3, zenith: '#040816', horizon: '#18244b', nadir: '#03050c',
    key: ['#d8e3ff', 2.4, [4, 10, 5]], hemi: ['#7e90d4', '#05070f', 0.3], rim: ['#7aa0ff', 1.1, [-7, 5, -8]],
    reflections: 'room', envIntensity: 0.42, table: { kind: 'slate', color: '#0c0f18', color2: '#161b28', gloss: 0.2 }, chrome: 'dark',
  },
};

export class Environment {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envMaps = {};
    this.kind = null;

    this.uniforms = {
      uMode: { value: 0 }, uTime: { value: 0 }, uCover: { value: 0.6 },
      uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uNadir: { value: new THREE.Color() },
      uSun: { value: new THREE.Color(0, 0, 0) }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uCloud: { value: new THREE.Color() }, uCloudShadow: { value: new THREE.Color() },
      uDeep: { value: new THREE.Color() }, uShallow: { value: new THREE.Color() },
    };
    const skyMat = new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(120, 48, 24), skyMat);
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    scene.add(this.sky);

    this.key = new THREE.DirectionalLight('#ffffff', 3);
    this.key.castShadow = true;
    const sc = this.key.shadow.camera;
    sc.left = -8; sc.right = 8; sc.top = 8; sc.bottom = -8; sc.near = 1; sc.far = 40;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.02;
    this.key.shadow.radius = 3.5;
    scene.add(this.key, this.key.target);
    this.rim = new THREE.DirectionalLight('#ffffff', 0.6);
    this.hemi = new THREE.HemisphereLight('#ffffff', '#000000', 0.4);
    scene.add(this.rim, this.hemi);

    const fade = canvasTexture(radialCanvas(256, [[0, 'rgba(255,255,255,1)'], [0.45, 'rgba(255,255,255,0.95)'], [1, 'rgba(255,255,255,0)']]), { srgb: false });
    this.table = new THREE.Mesh(
      new THREE.CircleGeometry(34, 96),
      new THREE.MeshPhysicalMaterial({ color: '#222', roughness: 0.6, transparent: true, alphaMap: fade, depthWrite: false }),
    );
    this.table.rotation.x = -Math.PI / 2;
    this.table.position.y = -0.4;
    this.table.receiveShadow = true;
    this.table.renderOrder = -5;
    scene.add(this.table);
  }

  envMap(kind) {
    if (this.envMaps[kind]) return this.envMaps[kind];
    let rt;
    if (ENVIRONMENTS[kind].reflections === 'room') {
      if (!this.envMaps.__room) this.envMaps.__room = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      rt = this.envMaps.__room;
    } else {
      const s = new THREE.Scene();
      const m = this.sky.clone();
      m.material = this.sky.material.clone();
      m.material.uniforms = THREE.UniformsUtils.clone(this.uniforms);
      s.add(m);
      rt = this.pmrem.fromScene(s, 0.02).texture;
      m.material.dispose();
    }
    this.envMaps[kind] = rt;
    return rt;
  }

  set(kind) {
    const e = ENVIRONMENTS[kind] || ENVIRONMENTS.study;
    if (this.kind === kind) return e;
    this.kind = kind;
    const U = this.uniforms;
    U.uMode.value = e.mode;
    U.uZenith.value.set(e.zenith);
    U.uHorizon.value.set(e.horizon);
    U.uNadir.value.set(e.nadir);
    U.uSun.value.set(e.sun || '#000000');
    U.uSunDir.value.set(...(e.sunDir || [0, 1, 0])).normalize();
    U.uCloud.value.set(e.cloud || '#ffffff');
    U.uCloudShadow.value.set(e.cloudShadow || '#888888');
    U.uDeep.value.set(e.deep || '#000000');
    U.uShallow.value.set(e.shallow || '#000000');
    U.uCover.value = e.cover ?? 0.5;

    const [kc, ki, kp] = e.key;
    this.key.color.set(kc); this.key.intensity = ki; this.key.position.set(...kp);
    const [rc, ri, rp] = e.rim;
    this.rim.color.set(rc); this.rim.intensity = ri; this.rim.position.set(...rp);
    this.hemi.color.set(e.hemi[0]); this.hemi.groundColor.set(e.hemi[1]); this.hemi.intensity = e.hemi[2];

    this.scene.environment = this.envMap(kind);
    this.scene.environmentIntensity = e.envIntensity;

    const tm = this.table.material;
    tm.map?.dispose();
    if (e.table) {
      this.table.visible = true;
      tm.map = canvasTexture(surfaceCanvas({ ...e.table, scale: 1 }, { size: 512, seed: 41 }), { wrap: true, repeat: [9, 9] });
      tm.color.set('#ffffff');
      tm.roughness = e.table.kind === 'felt' ? 0.95 : 0.6 - (e.table.gloss || 0) * 0.45;
      tm.clearcoat = (e.table.gloss || 0) * 0.8;
      tm.needsUpdate = true;
    } else {
      this.table.visible = false;
      tm.map = null;
    }
    return e;
  }

  update(t) { this.uniforms.uTime.value = t; }
}
