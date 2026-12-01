// The interface takes its colours from the board you play on: the scene decides light/dark chrome,
// and each preset carries an accent picked to sit with its materials.
import { ENVIRONMENTS } from '../three/environment.js';
import { hexToRgb } from '../three/textures.js';

const CHROME = {
  study: { panel: 'rgba(29, 21, 16, 0.9)', solid: '#1d1510', ink: '#f4e8d6', muted: '#bba58d', line: 'rgba(244, 232, 214, 0.13)', field: 'rgba(255, 240, 220, 0.07)', scheme: 'dark' },
  studio: { panel: 'rgba(25, 28, 32, 0.9)', solid: '#191c20', ink: '#eef1f4', muted: '#9ca6b0', line: 'rgba(238, 241, 244, 0.12)', field: 'rgba(255, 255, 255, 0.06)', scheme: 'dark' },
  night: { panel: 'rgba(13, 18, 36, 0.88)', solid: '#0d1224', ink: '#e9edff', muted: '#a1abd8', line: 'rgba(233, 237, 255, 0.13)', field: 'rgba(200, 210, 255, 0.07)', scheme: 'dark' },
  sky: { panel: 'rgba(243, 249, 253, 0.9)', solid: '#f3f9fd', ink: '#0c2a40', muted: '#4b6a81', line: 'rgba(12, 42, 64, 0.13)', field: 'rgba(12, 42, 64, 0.06)', scheme: 'light' },
  sunset: { panel: 'rgba(255, 246, 242, 0.9)', solid: '#fff6f2', ink: '#381a2f', muted: '#85586a', line: 'rgba(56, 26, 47, 0.13)', field: 'rgba(56, 26, 47, 0.06)', scheme: 'light' },
};

const PRESET_ACCENT = {
  'clouds-ocean': '#0b67a3', 'cherry-granite': '#e8b36d', tournament: '#e6c07b', 'marble-hall': '#86cfb2',
  'midnight-glass': '#a9bdff', 'gold-onyx': '#e6c25e', 'classic-green': '#98c164', 'classic-brown': '#e3b483',
  glacier: '#1b69a8', sakura: '#bc3b65', 'slate-copper': '#e39a66', amethyst: '#c4a7ff',
};

function lum([r, g, b]) {
  const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const toHex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');

/** Pull a colour toward white/black until it reaches the target contrast against the panel. */
function readableAccent(hex, panelHex, scheme, target = 4.5) {
  let c = hexToRgb(hex);
  const bg = hexToRgb(panelHex);
  const toward = scheme === 'dark' ? [255, 255, 255] : [0, 0, 0];
  for (let i = 0; i < 24 && contrast(c, bg) < target; i++) c = c.map((v, k) => v + (toward[k] - v) * 0.12);
  return toHex(c);
}

export function chromeFor(theme, themeId) {
  const env = theme?.env?.kind && ENVIRONMENTS[theme.env.kind] ? theme.env.kind : 'study';
  const ch = CHROME[env];
  const raw = PRESET_ACCENT[themeId] || theme?.board?.dark?.color || '#e8b36d';
  const accent = readableAccent(raw, ch.solid, ch.scheme, themeId in PRESET_ACCENT ? 3 : 4.5);
  const a = hexToRgb(accent);
  const accentInk = contrast(a, [255, 255, 255]) >= contrast(a, hexToRgb(ch.solid)) ? '#ffffff' : ch.solid;
  return { ...ch, env, accent, accentInk, accentSoft: `rgba(${a.join(',')}, 0.16)` };
}

export function applyChrome(theme, themeId) {
  const c = chromeFor(theme, themeId);
  const s = document.documentElement.style;
  s.setProperty('--panel', c.panel);
  s.setProperty('--panel-solid', c.solid);
  s.setProperty('--ink', c.ink);
  s.setProperty('--muted', c.muted);
  s.setProperty('--line', c.line);
  s.setProperty('--field', c.field);
  s.setProperty('--accent', c.accent);
  s.setProperty('--accent-ink', c.accentInk);
  s.setProperty('--accent-soft', c.accentSoft);
  document.documentElement.dataset.scheme = c.scheme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', c.solid);
  return c;
}
