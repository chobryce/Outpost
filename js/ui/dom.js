// Tiny DOM toolkit. All user-provided text goes through textContent — never innerHTML.
import { RANKS, titleInfo } from '../shared/constants.js';

export function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = [el.className, v].filter(Boolean).join(' ');
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'text') el.textContent = v;
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el) { while (el.firstChild) el.firstChild.remove(); return el; }
export function mount(el, ...children) { clear(el); append(el, children); return el; }

const SVG = 'http://www.w3.org/2000/svg';
const ICONS = {
  resign: 'M6 21V4M6 4h11l-2.5 4L17 12H6',
  draw: 'M6 9h12M6 15h12',
  x: 'M6 6l12 12M18 6L6 18',
  flip: 'M4.5 12a7.5 7.5 0 0 1 13.2-4.9M19.5 12a7.5 7.5 0 0 1-13.2 4.9M18.5 3.5v4h-4M5.5 20.5v-4h4',
  cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5',
  top: 'M4 4h16v16H4zM4 12h16M12 4v16',
  chat: 'M4 5h16v11H9l-5 4z',
  send: 'M4 12l16-8-6 16-2.5-6.5z',
  copy: 'M9 9h11v11H9zM5 15V4h11',
  check: 'M5 12.5l4.5 4.5L19 7',
  first: 'M17 6l-6 6 6 6M7 6v12',
  prev: 'M15 6l-6 6 6 6',
  next: 'M9 6l6 6-6 6',
  last: 'M7 6l6 6-6 6M17 6v12',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c.8-3.6 3.8-5.5 7.5-5.5s6.7 1.9 7.5 5.5',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.3 3.2-5 6.5-5s5.9 1.7 6.5 5M16 4.3a3.5 3.5 0 0 1 0 6.4M18 15.2c2 .6 3.2 2.2 3.5 4.8',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  sound: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11',
  mute: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4zM16 9.5l5 5M21 9.5l-5 5',
  download: 'M12 4v11M7 10.5l5 5 5-5M5 20h14',
  upload: 'M12 20V9M7 13.5l5-5 5 5M5 4h14',
  shield: 'M12 3l7.5 3v6c0 4.6-3.2 7.8-7.5 9-4.3-1.2-7.5-4.4-7.5-9V6z',
  logout: 'M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10',
  plus: 'M12 5v14M5 12h14',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  trash: 'M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13',
  key: 'M14.5 9.5a4.5 4.5 0 1 1-1.3-3.2l1.3-1.3M13.2 10.8L21 3M17.5 6.5l2 2M15.5 8.5l1.5 1.5',
  play: 'M8 5v14l11-7z',
  crown: 'M4 18h16M5 15l-1-8 5 4 3-6 3 6 5-4-1 8z',
  ban: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.6 5.6l12.8 12.8',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  menu: 'M4 7h16M4 12h16M4 17h16',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.5 9.5a1.5 1.5 0 1 0 0-.01',
  warn: 'M12 4l9 16H3zM12 10v4.5M12 17.5v.01',
  search: 'M10.5 17.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4.5-4.5',
  board: 'M4 4h16v16H4zM12 4v16M4 12h16',
  inbox: 'M4 13l2.5-8h11l2.5 8v6H4zM4 13h5l1 2.5h4l1-2.5h5',
  calendar: 'M4 6h16v14H4zM4 10h16M8 4v4M16 4v4',
};

export function icon(name, size = 18) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', ICONS[name] || ICONS.x);
  svg.append(p);
  return svg;
}

// ---- formatting ---------------------------------------------------------------------------------

export function flag(cc) {
  if (!/^[A-Z]{2}$/.test(cc || '')) return '';
  return String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0)));
}

let regionNames;
export function countryName(cc) {
  try { regionNames ||= new Intl.DisplayNames(['en'], { type: 'region' }); return regionNames.of(cc); } catch { return cc; }
}

/** All ISO-3166 alpha-2 codes the browser can name. */
export function countryList() {
  const out = [];
  const skip = new Set(['EU', 'EZ', 'UN', 'QO', 'ZZ', 'XA', 'XB', 'AA', 'XK']);
  for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
    const cc = String.fromCharCode(a, b);
    if (skip.has(cc)) continue;
    const n = countryName(cc);
    if (n && n !== cc) out.push([cc, n]);
  }
  out.push(['XK', 'Kosovo']);
  return out.sort((x, y) => x[1].localeCompare(y[1]));
}

export function timeAgo(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  const m = s / 60;
  if (m < 60) return `${Math.floor(m)} min ago`;
  const hh = m / 60;
  if (hh < 24) return `${Math.floor(hh)} h ago`;
  const d = hh / 24;
  if (d < 30) return `${Math.floor(d)} d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function fmtClock(ms) {
  if (ms == null) return '∞';
  const t = Math.max(0, ms);
  const totalS = Math.floor(t / 1000);
  const h = Math.floor(totalS / 3600);
  const m = Math.floor((totalS % 3600) / 60);
  const s = totalS % 60;
  if (h) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  if (t < 10_000) return `${m}:${String(s).padStart(2, '0')}.${Math.floor((t % 1000) / 100)}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// ---- components ---------------------------------------------------------------------------------

function hue(str) {
  let x = 0;
  for (const c of String(str)) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return x % 360;
}

export function avatar(user, size = 36) {
  const el = h('span.avatar', { style: { width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.42)}px` }, title: user?.username || '' });
  if (user?.avatar) {
    const img = h('img', { alt: '', src: user.avatar, loading: 'lazy', decoding: 'async', draggable: 'false' });
    img.addEventListener('error', () => { img.remove(); el.textContent = (user.username || '?')[0].toUpperCase(); });
    el.append(img);
  } else {
    el.textContent = (user?.username || '?')[0].toUpperCase();
    el.style.background = `hsl(${hue(user?.username || '')} 42% 42%)`;
  }
  return el;
}

/**
 * Join dates the owner sets are stored at noon UTC so they read as that exact day; real
 * sign-up times are shown in the viewer's own time zone.
 */
export const isSetDate = (ts) => ts % 86_400_000 === 43_200_000;
export function fmtJoined(ts) {
  return new Date(ts).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric', ...(isSetDate(ts) ? { timeZone: 'UTC' } : {}) });
}

/** Site rank badge (Owner, Admin, …). The shine plays on hover. */
export function rankBadge(id) {
  const r = RANKS[id];
  if (!r) return null;
  return h(`span.rank.rank-${id}`, { title: `${r.label}: ${r.blurb}`, text: r.label });
}

/** Chess-style title (GM gold, IM silver, FM bronze, CM steel, custom neutral). */
export function titleTag(t) {
  const info = titleInfo(t);
  if (!info) return null;
  return h(`span.title-tag.title-${info.tier}`, { title: info.name === 'Custom title' ? t : info.name, text: t });
}

/** [rank badges][title] name — used everywhere a player's name appears. */
export function nameTag(user, { link = true, text = null, maxRanks = Infinity } = {}) {
  const name = text ?? user?.username ?? '';
  const ranks = (user?.ranks || []).slice(0, maxRanks).map(rankBadge);
  const label = link && user?.username
    ? h('a.name-link', { href: `#/@/${encodeURIComponent(user.username)}`, text: name })
    : h('span.name-text', { text: name });
  return h('span.name-tag', {}, ranks, titleTag(user?.title), label);
}

export function button(label, onClick, { kind = '', iconName = null, title = null, disabled = false, type = 'button' } = {}) {
  return h(`button.btn${kind ? '.btn-' + kind : ''}`, { type, onClick, title, disabled, 'aria-label': title || null },
    iconName ? icon(iconName) : null, label ? h('span', { text: label }) : null);
}

export function toggle(checked, onChange, label, hint = null) {
  const input = h('input', { type: 'checkbox', role: 'switch' });
  input.checked = Boolean(checked);
  input.addEventListener('change', () => onChange(input.checked));
  return h('label.toggle', {}, h('span.toggle-text', {}, h('span', { text: label }), hint ? h('small.muted', { text: hint }) : null), input, h('span.toggle-track', {}, h('span.toggle-thumb')));
}

export function segmented(options, value, onChange, { name = 'seg' } = {}) {
  const wrap = h('div.segmented', { role: 'radiogroup' });
  for (const [val, label, ic] of options) {
    const id = `${name}-${val}-${Math.random().toString(36).slice(2, 7)}`;
    const input = h('input', { type: 'radio', name, id, value: val });
    input.checked = val === value;
    input.addEventListener('change', () => onChange(val));
    wrap.append(input, h('label', { for: id }, ic ? (ic instanceof Node ? ic : icon(ic)) : null, label ? h('span', { text: label }) : null));
  }
  return wrap;
}

export function field(label, control, hint = null) {
  return h('label.field', {}, h('span.field-label', { text: label }), control, hint ? h('small.muted', { text: hint }) : null);
}

export function select(options, value, onChange) {
  const s = h('select');
  for (const [v, l] of options) {
    const o = h('option', { value: v, text: l });
    if (v === value) o.selected = true;
    s.append(o);
  }
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

// ---- toasts & modals ----------------------------------------------------------------------------

export function toast(message, { kind = 'info', actions = [], timeout = 4500 } = {}) {
  const root = document.getElementById('toast-root');
  const el = h(`div.toast.toast-${kind}`, { role: kind === 'error' ? 'alert' : 'status' }, h('span.toast-text', { text: message }));
  const close = () => { el.classList.add('leaving'); setTimeout(() => el.remove(), 180); };
  if (actions.length) {
    el.append(h('div.toast-actions', {}, actions.map(([label, fn, k]) => button(label, () => { close(); fn?.(); }, { kind: k || '' }))));
  }
  root.append(el);
  if (timeout) setTimeout(close, timeout);
  return close;
}

export function modal({ title, body, actions = [], dismissable = true, wide = false, className = '' }) {
  const root = document.getElementById('modal-root');
  const prevFocus = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    wrap.classList.add('leaving');
    document.removeEventListener('keydown', onKey);
    setTimeout(() => wrap.remove(), 160);
    prevFocus?.focus?.();
  };
  const onKey = (e) => { if (e.key === 'Escape' && dismissable) close(); };
  const card = h(`div.modal${wide ? '.modal-wide' : ''}`, { role: 'dialog', 'aria-modal': 'true', 'aria-label': title || 'Dialog', class: className },
    title ? h('h2.modal-title', { text: title }) : null,
    h('div.modal-body', {}, body),
    actions.length ? h('div.modal-actions', {}, actions.map(([label, fn, kind]) => button(label, () => { if (fn?.() !== false) close(); }, { kind: kind || '' }))) : null,
  );
  const wrap = h('div.modal-wrap', { onClick: (e) => { if (e.target === wrap && dismissable) close(); } }, card);
  root.append(wrap);
  document.addEventListener('keydown', onKey);
  setTimeout(() => (card.querySelector('[autofocus], input, button.btn-primary, button') || card).focus?.(), 30);
  return { close, card };
}

export function confirmDialog(title, text, okLabel = 'Confirm', kind = 'primary') {
  return new Promise((resolve) => {
    const m = modal({
      title,
      body: h('p', { text }),
      actions: [['Cancel', () => resolve(false)], [okLabel, () => resolve(true), kind]],
    });
    m.card.addEventListener('keydown', () => {});
  });
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* ignore */ }
    ta.remove();
    return ok;
  }
}

export function download(filename, text, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Resize an image file client-side (keeps uploads small). square=true centre-crops. */
export async function processImage(file, { max = 1024, square = false, quality = 0.88 } = {}) {
  if (!file || !/^image\/(png|jpe?g|webp|gif|avif)$/.test(file.type)) throw new Error('Choose a PNG, JPEG or WebP image.');
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error("That image couldn't be read.");
  let sw = bmp.width, sh = bmp.height, sx = 0, sy = 0;
  if (square) { const s = Math.min(sw, sh); sx = (sw - s) / 2; sy = (sh - s) / 2; sw = sh = s; }
  const scale = Math.min(1, max / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.round(sw * scale);
  c.height = Math.round(sh * scale);
  c.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
  let blob = await new Promise((r) => c.toBlob(r, 'image/webp', quality));
  if (!blob || blob.type !== 'image/webp') blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', quality));
  return blob;
}

export const blobToDataUrl = (blob) => new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(blob); });
