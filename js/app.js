// App shell: boot, auth state, routing, top bar, global notifications, stage layout.
import { Stage } from './three/stage.js';
import { Demo } from './game/demo.js';
import { LocalHub } from './game/local.js';
import { sound } from './game/sound.js';
import { api, ApiError, Socket } from './net.js';
import { h, mount, icon, avatar, toast, modal, button } from './ui/dom.js';
import { applyChrome } from './ui/palette.js';
import { defaultTheme, DEFAULT_THEME_ID, sanitizeTheme } from './shared/themes.js';
import { DEFAULT_GAMEPLAY, sanitizeGameplay, SITE_NAME, QUICK_PAIRS, tcLabel, parseTc } from './shared/constants.js';

const PREVIEW_KEY = 'outpost.preview.v1';

class App {
  constructor() {
    this.views = {};
    this.view = null;
    this.me = null;
    this.stats = { online: 0, games: 0 };
    this.seek = null;
    this.challenges = new Map();
    this.activeGame = null;
    this.preview = false;
    this.friendRequests = 0;
  }

  register(name, factory) { this.views[name] = factory; }

  get settings() {
    return this.me?.settings || { gameplay: { ...DEFAULT_GAMEPLAY }, theme: defaultTheme(), themeId: DEFAULT_THEME_ID };
  }

  async boot() {
    this.panel = document.getElementById('panel');
    this.stageUi = document.getElementById('stage-ui');
    this.topbar = document.getElementById('topbar');
    this.stage = new Stage(document.getElementById('board3d'), {
      onUserMove: (from, to, o) => this.view?.onUserMove?.(from, to, o),
      onCancelPremove: () => this.view?.cancelPremove?.(),
    });
    this.demo = new Demo(this.stage);
    applyChrome(defaultTheme(), DEFAULT_THEME_ID);
    const themeReady = this.stage.setTheme(defaultTheme());

    try {
      this.config = await api('api/config');
      if (!this.config?.providers) throw new Error('no server');
    } catch {
      this.preview = true;
      this.config = { siteName: SITE_NAME, providers: {}, quickPairs: QUICK_PAIRS, preview: true };
    }
    this.local = new LocalHub(() => this.me);

    if (this.preview) {
      this.me = this.loadPreviewUser();
    } else {
      try {
        const r = await api('api/me');
        if (r.mfaRequired) this.mfaPending = r.username || true;
        else this.setMe(r.user, r);
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 401) toast(e.message, { kind: 'error' });
      }
    }
    await themeReady;
    if (this.me) await this.applySettings(this.me.settings);
    if (this.me && !this.preview) this.connect();

    window.addEventListener('hashchange', () => this.route());
    window.addEventListener('resize', () => this.layout());
    document.addEventListener('keydown', (e) => this.view?.onKey?.(e));
    this.route();
    document.body.classList.add('ready');
  }

  // ---- preview (no server) -------------------------------------------------------------------

  loadPreviewUser() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(PREVIEW_KEY) || '{}'); } catch { /* storage unavailable */ }
    return {
      id: 'preview', username: saved.username || 'you', displayName: saved.displayName || '', avatar: saved.avatar || '',
      country: saved.country || '', bio: saved.bio || '', location: saved.location || '', createdAt: saved.createdAt || Date.now(),
      ratings: {}, stats: { w: 0, l: 0, d: 0 }, identities: [], twoFactor: false,
      settings: {
        gameplay: sanitizeGameplay(saved.gameplay),
        theme: saved.theme ? sanitizeTheme(saved.theme) : defaultTheme(),
        themeId: saved.themeId || DEFAULT_THEME_ID,
        welcomed: true,
      },
    };
  }

  savePreviewUser() {
    const m = this.me;
    try {
      localStorage.setItem(PREVIEW_KEY, JSON.stringify({
        username: m.username, displayName: m.displayName, avatar: m.avatar, country: m.country, bio: m.bio, location: m.location,
        createdAt: m.createdAt, gameplay: m.settings.gameplay, theme: m.settings.theme, themeId: m.settings.themeId,
      }));
    } catch { /* storage unavailable or full */ }
  }

  // ---- auth & settings -----------------------------------------------------------------------

  setMe(user, extra = {}) {
    this.me = user;
    if (extra.online != null) this.stats = { online: extra.online, games: extra.games };
    if (extra.game !== undefined) this.activeGame = extra.game;
    this.renderTopbar();
  }

  async applySettings(s) {
    const g = s.gameplay;
    sound.enabled = g.sound;
    sound.volume = g.volume;
    this.stage.setOptions({ coords: g.coords, showLegal: g.showLegal, highlightLast: g.highlightLast, animation: g.animation });
    applyChrome(s.theme, s.themeId);
    await this.stage.setTheme(s.theme);
  }

  /** Persist settings (server or local preview) and apply them. */
  async saveSettings(patch) {
    if (this.preview) {
      const s = this.me.settings;
      if (patch.gameplay) s.gameplay = sanitizeGameplay(patch.gameplay, s.gameplay);
      if (patch.theme) { s.theme = sanitizeTheme(patch.theme); s.themeId = patch.themeId || 'custom'; }
      this.savePreviewUser();
    } else {
      const r = await api('api/me/settings', { method: 'POST', body: patch });
      this.me = r.user;
    }
    await this.applySettings(this.me.settings);
    return this.me;
  }

  async signOut() {
    try { await api('api/logout', { method: 'POST' }); } catch { /* ignore */ }
    this.socket?.close();
    this.socket = null;
    this.me = null;
    location.hash = '#/login';
    location.reload();
  }

  // ---- socket ----------------------------------------------------------------------------------

  connect() {
    if (this.socket) return;
    const s = new Socket();
    this.socket = s;
    s.on('hello', (m) => {
      this.stats = { online: m.online, games: m.games };
      this.activeGame = m.game;
      this.seek = m.seek;
      this.challenges = new Map(m.challenges.map((c) => [c.id, c]));
      this.renderTopbar();
      this.view?.onHello?.(m);
      if (this.view?.name === 'game' && this.view.gameId) s.send({ t: 'join', gameId: this.view.gameId });
    });
    s.on('online', (m) => { this.stats = { online: m.online, games: m.games }; this.updateOnline(); });
    s.on('seek', (m) => { this.seek = m.seek; this.view?.onSeek?.(m.seek); });
    s.on('challenge', (m) => {
      const isNew = !this.challenges.has(m.c.id);
      this.challenges.set(m.c.id, m.c);
      this.view?.onChallenges?.();
      if (isNew && m.c.to?.username === this.me?.username && m.c.from.username !== this.me?.username) this.notifyChallenge(m.c);
    });
    s.on('challengeGone', (m) => {
      const c = this.challenges.get(m.id);
      this.challenges.delete(m.id);
      this.view?.onChallenges?.();
      if (c && c.from.username === this.me?.username && m.reason === 'declined') toast(`${c.to?.username || 'They'} declined your challenge.`);
      this.closeChallengeToast?.(m.id);
    });
    s.on('gameStart', (m) => {
      this.activeGame = m.gameId;
      sound.play('start');
      if (this.view?.name !== 'game' || this.view.gameId !== m.gameId) location.hash = `#/game/${m.gameId}`;
    });
    s.on('end', (m) => {
      if (this.activeGame === m.gameId) this.activeGame = null;
      if (m.elsewhere && this.view?.gameId !== m.gameId) {
        toast(`Your game ended: ${m.text}.`, { actions: [['View', () => { location.hash = `#/game/${m.gameId}`; }]] });
      }
    });
    s.on('friendRequest', (m) => {
      this.friendRequests++;
      this.renderTopbar();
      sound.play('notify');
      toast(`${m.from.username} sent you a friend request.`, { actions: [['View', () => { location.hash = '#/friends'; }]] });
    });
    s.on('friendAccepted', (m) => toast(`${m.by.username} accepted your friend request.`));
    s.on('presence', (m) => this.view?.onPresence?.(m));
    s.on('error', (m) => { if (!this.view?.onSocketError?.(m)) toast(m.message, { kind: 'error' }); });
    s.on('close', () => this.view?.onDisconnect?.());
    s.on('open', () => this.view?.onReconnect?.());
    s.connect();
  }

  /** Transport for a game id: the server socket, or the in-browser practice hub. */
  transportFor(gameId) {
    return this.local.isLocal(gameId) ? this.local : this.socket;
  }

  notifyChallenge(c) {
    sound.play('notify');
    const label = `${c.from.username} challenges you: ${tcLabel(parseTc(c.tc))} ${c.rated ? 'rated' : 'casual'}${c.color !== 'random' ? `, they play ${c.color}` : ''}.`;
    const close = toast(label, {
      timeout: 0,
      actions: [['Decline', () => this.socket.send({ t: 'declineChallenge', id: c.id })], ['Accept', () => this.socket.send({ t: 'acceptChallenge', id: c.id }), 'primary']],
    });
    const prev = this.closeChallengeToast;
    this.closeChallengeToast = (id) => { if (id === c.id) close(); prev?.(id); };
  }

  // ---- routing ---------------------------------------------------------------------------------

  parseHash() {
    const raw = location.hash.replace(/^#\/?/, '');
    const [path, qs] = raw.split('?');
    const parts = path.split('/').filter(Boolean);
    return { parts, query: new URLSearchParams(qs || '') };
  }

  route() {
    const { parts, query } = this.parseHash();
    let name = parts[0] || '';
    let params = {};
    if (name === 'game') params = { id: parts[1] };
    else if (name === 'join') params = { id: parts[1] };
    else if (name === '@') { name = 'profile'; params = { username: decodeURIComponent(parts[1] || '') }; }
    else if (name === 'settings') params = { tab: parts[1] || 'profile' };
    else if (name === '2fa') name = 'twofa';
    if (!name) name = 'lobby';

    const needsAuth = !['login', 'twofa'].includes(name);
    if (this.mfaPending && name !== 'twofa') { location.hash = '#/2fa'; return; }
    if (!this.me && !this.mfaPending && needsAuth) {
      if (name !== 'lobby' && name !== 'welcome') sessionStorage.setItem('outpost.returnTo', location.hash);
      name = 'login';
    }
    if (this.me && (name === 'login' || name === 'twofa')) name = 'lobby';
    if (this.me && !this.preview) {
      const back = sessionStorage.getItem('outpost.returnTo');
      if (back && back !== location.hash) { sessionStorage.removeItem('outpost.returnTo'); location.hash = back; return; }
    }
    if (name === 'welcome') { name = 'lobby'; params.welcome = true; }

    const factory = this.views[name] || this.views.lobby;
    this.view?.unmount?.();
    this.stageUi.replaceChildren();
    document.body.className = `route-${name}${this.me ? '' : ' signed-out'}`;
    this.view = factory(this, params, query);
    this.view.name = name;
    this.renderTopbar();
    this.view.mount?.();
    this.layout();
  }

  /** Centre the board in whatever the panel leaves free. */
  layout() {
    const mobile = window.innerWidth <= 900;
    const panelVisible = this.panel.childElementCount > 0;
    const right = !mobile && panelVisible ? this.panel.getBoundingClientRect().width + 16 : 0;
    const top = mobile ? 48 : 60;
    this.stage.setInset({ right, top, bottom: mobile ? 8 : 0 });
  }

  // ---- top bar ---------------------------------------------------------------------------------

  renderTopbar() {
    const n = this.view?.name;
    const link = (href, label, ic, active, dot) => h('a', { href, class: active ? 'active' : '', 'aria-current': active ? 'page' : null, title: label }, icon(ic), h('span', { text: label }), dot ? h('i.badge-dot') : null);
    const right = h('div.top-right');
    if (this.preview) right.append(h('span.preview-pill', { text: 'Preview', title: 'Running without the server: practice board only' }));
    if (this.me && !this.preview) right.append(h('span.online-pill', { id: 'online-pill', text: `${this.stats.online} online` }));
    if (this.me) {
      const btn = h('button.me-button', { type: 'button', 'aria-haspopup': 'menu', onClick: (e) => this.openMenu(e) }, avatar(this.me, 32), h('span', { text: this.me.username }));
      right.append(btn);
    }
    mount(this.topbar,
      h('a.brand', { href: '#/', text: this.config?.siteName || SITE_NAME }),
      this.me ? h('nav.nav', { 'aria-label': 'Main' },
        link('#/', 'Play', 'play', n === 'lobby'),
        this.preview ? null : link('#/friends', 'Friends', 'users', n === 'friends', this.friendRequests > 0),
        link(`#/@/${encodeURIComponent(this.me.username)}`, 'Profile', 'user', n === 'profile' && this.view?.username?.toLowerCase() === this.me.username.toLowerCase()),
        link('#/settings', 'Settings', 'sliders', n === 'settings'),
      ) : null,
      right,
    );
  }

  updateOnline() {
    const el = document.getElementById('online-pill');
    if (el) el.textContent = `${this.stats.online} online`;
  }

  openMenu() {
    document.querySelector('.menu')?.remove();
    const menu = h('div.menu', { role: 'menu' },
      h('a', { href: `#/@/${encodeURIComponent(this.me.username)}`, role: 'menuitem' }, icon('user'), 'Your profile'),
      h('a', { href: '#/settings', role: 'menuitem' }, icon('sliders'), 'Settings'),
      this.preview ? null : h('button', { type: 'button', role: 'menuitem', onClick: () => this.signOut() }, icon('logout'), 'Sign out'),
    );
    document.body.append(menu);
    const off = (e) => { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('pointerdown', off, true); } };
    setTimeout(() => document.addEventListener('pointerdown', off, true));
    menu.addEventListener('click', () => menu.remove());
  }

  /** Idle board (lobby, profile, settings): demo game, white at the bottom, slow orbit. */
  idleBoard() {
    this.stage.setInteraction({ enabled: false });
    this.stage.setPremove(null);
    this.stage.setIdle(true);
    this.stage.setOrientation('w');
    this.stage.setCameraMode('3d', { animate: true });
    this.demo.start();
  }

  stopIdle() {
    this.demo.stop();
    this.stage.setIdle(false);
  }
}

export const app = new App();
window.__app = app; // handy in devtools
export { h, button, modal, toast };
