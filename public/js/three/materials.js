import * as THREE from 'three';
import { surfaceCanvas } from './textures.js';

let maxAnisotropy = 8;
export const setMaxAnisotropy = (n) => { maxAnisotropy = n; };

export function canvasTexture(canvas, { srgb = true, wrap = false, repeat = null } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = maxAnisotropy;
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  return t;
}

/** Physically based material for one side's pieces. Custom images are deliberately not supported here. */
export function pieceMaterial(spec) {
  const g = spec.gloss ?? 0.6;
  const m = new THREE.MeshPhysicalMaterial({ color: '#ffffff' });
  const tex = (kind, seed) => canvasTexture(
    surfaceCanvas({ kind, color: spec.color, color2: spec.color2, scale: 1 }, { size: 512, seed, cylinder: true }),
    { wrap: true },
  );
  switch (spec.kind) {
    case 'matte':
      m.color.set(spec.color); m.roughness = 0.85; m.sheen = 0.5; m.sheenColor.set(spec.color2); m.sheenRoughness = 0.7;
      break;
    case 'wood':
      m.map = tex('wood', 3); m.roughness = 0.55 - g * 0.22; m.clearcoat = g; m.clearcoatRoughness = 0.22 - g * 0.16;
      break;
    case 'marble':
      m.map = tex('marble', 5); m.roughness = 0.3 - g * 0.2; m.clearcoat = 0.3 + g * 0.6; m.clearcoatRoughness = 0.06;
      break;
    case 'granite':
      m.map = tex('granite', 7); m.roughness = 0.48 - g * 0.25; m.clearcoat = g * 0.7; m.clearcoatRoughness = 0.12;
      break;
    case 'metal':
      m.map = tex('metal', 9); m.metalness = 1; m.roughness = 0.42 - g * 0.3;
      break;
    case 'glass':
      m.color.set(spec.color); m.transmission = 1; m.thickness = 0.55; m.ior = 1.52; m.roughness = Math.max(0.02, 0.24 - g * 0.22);
      m.attenuationColor.set(spec.color2); m.attenuationDistance = 0.5; m.specularIntensity = 1; m.clearcoat = 0.6; m.clearcoatRoughness = 0.05;
      break;
    case 'pearl':
      m.color.set(spec.color); m.roughness = 0.32 - g * 0.16; m.iridescence = 1; m.iridescenceIOR = 1.35;
      m.iridescenceThicknessMinimum = 180; m.iridescenceThicknessMaximum = 520; m.sheen = 0.3; m.sheenColor.set(spec.color2); m.sheenRoughness = 0.4; // more sheen washes the shading out on light squares
      m.clearcoat = 0.5 + g * 0.5; m.clearcoatRoughness = 0.08;
      break;
    case 'clouds':
      m.map = tex('clouds', 11); m.roughness = 0.5; m.sheen = 0.6; m.sheenColor.set('#ffffff'); m.clearcoat = g * 0.6;
      break;
    case 'ocean':
      m.color.set(spec.color); m.transmission = 0.8; m.thickness = 0.6; m.ior = 1.45; m.roughness = 0.16 - g * 0.1;
      m.attenuationColor.set(spec.color2); m.attenuationDistance = 0.5; m.clearcoat = 1; m.clearcoatRoughness = 0.04;
      break;
    case 'lacquer':
    default:
      m.color.set(spec.color); m.roughness = 0.42 - g * 0.24; m.clearcoat = 0.55 + g * 0.45; m.clearcoatRoughness = 0.2 - g * 0.15;
      break;
  }
  return m;
}

export function disposeMaterial(m) {
  if (!m) return;
  for (const k of ['map', 'roughnessMap', 'bumpMap', 'normalMap', 'alphaMap']) m[k]?.dispose?.();
  m.dispose();
}
