// App shell: boot, auth state, routing, top bar, global notifications, stage layout.
import { Stage } from './three/stage.js';
import { Demo } from './game/demo.js';
import { LocalHub } from './game/local.js';
import { sound } from './game/sound.js';
import { api, ApiError, Socket } from './net.js';
import { h, mount, icon, avatar, toast, modal, button, nameTag } from './ui/dom.js';
import { showWarnings, muteAppealDialog, fmtUntil } from './ui/mod.js';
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
        else {
          this.setMe(r.user, r);
          showWarnings(this, r.user.warnings);
          if (r.user.unreadNotices) toast(`You have ${r.user.unreadNotices} new message${r.user.unreadNotices === 1 ? '' : 's'}.`, { timeout: 8000, actions: [['Inbox', () => { location.hash = '#/inbox'; }]] });
        }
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
    this.stage.setOptions({ coords: g.coords, showLegal: g.showLegal, highlightLast: g.highlightLast, animation: g.animation, pieceSet: g.pieceSet || 'outpost' });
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
    // Moderation
    s.on('warning', (m) => { sound.play('notify'); showWarnings(this, [m.warning]); });
    s.on('modNotice', (m) => {
      if (m.kind === 'muted') {
        this.me.mutedUntil = m.until;
        toast(`You've been muted ${fmtUntil(m.until, m.permanent)}${m.reason ? `: ${m.reason}` : ''}.`, { kind: 'error', timeout: 0, actions: [['Appeal', () => muteAppealDialog()]] });
      } else if (m.kind === 'unmuted') {
        this.me.mutedUntil = 0;
        toast('You can chat again.');
      }
      this.view?.onMeChanged?.();
    });
    s.on('banned', (m) => {
      s.close();
      this.socket = null;
      this.me = null;
      document.querySelectorAll('.toast').forEach((t) => t.remove());
      modal({
        title: 'Your account has been banned',
        dismissable: false,
        body: h('div', { style: { display: 'grid', gap: '8px' } },
          h('p', { text: m.until ? `You're banned ${fmtUntil(m.until, m.permanent)} for ${String(m.category || 'breaking the rules').toLowerCase()}.` : m.message }),
          m.reason ? h('p.small.muted', { text: `Note from staff: ${m.reason}` }) : null,
          h('p.small.muted', { text: 'Think this is a mistake? Appeal it and an admin will review it.' })),
        actions: [['Appeal', () => { location.hash = `#/appeal/${m.appeal}`; location.reload(); }, 'primary']],
      });
    });
    s.on('refreshMe', async () => {
      try { const r = await api('api/me'); if (r.user) { this.setMe(r.user); this.view?.onMeChanged?.(); } } catch { /* next reload picks it up */ }
    });
    s.on('appealResult', (m) => {
      const what = m.kind === 'ban' ? 'ban' : 'mute';
      const text = { accepted: `Your ${what} appeal was accepted. It's been lifted.`, reduced: `Your ${what} appeal was accepted: it's been shortened.`, denied: `Your ${what} appeal was denied.` }[m.status];
      toast(`${text}${m.reply ? ` ${m.reply}` : ''}`, { timeout: 0 });
    });
    s.on('staffNew', (m) => {
      if (!this.me || !m.counts) return;
      const before = this.me.staffCounts || {};
      this.me.staffCounts = m.counts;
      this.renderTopbar();
      this.view?.onStaffNew?.(m.kind);
      const key = { report: 'reports', appeal: 'appeals', request: 'requests' }[m.kind];
      if (key && (m.counts[key] || 0) > (before[key] || 0) && this.view?.name !== 'staff') {
        const label = { reports: 'New report', appeals: 'New appeal', requests: 'New unban request' }[key];
        sound.play('notify');
        toast(`${label} to review.`, { actions: [['Open', () => { location.hash = `#/staff/${key}`; }]] });
      }
    });
    s.on('notice', (m) => {
      if (!this.me) return;
      this.me.unreadNotices = m.unread;
      this.renderTopbar();
      if (this.view?.name === 'inbox') { this.view.onNotice?.(); return; }
      sound.play('notify');
      toast(m.notice.title, { timeout: 8000, actions: [['Inbox', () => { location.hash = '#/inbox'; }]] });
    });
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
    else if (name === 'appeal') params = { token: parts[1] || '' };
    else if (name === 'staff') params = { tab: parts[1] || 'reports' };
    else if (name === 'appeals') { name = 'staff'; params = { tab: 'appeals' }; }
    // The static preview opens on the homepage (it has a stand-in player, so it would land on Play).
    if (!name) name = this.preview && !location.hash ? 'home' : 'lobby';

    const needsAuth = !['login', 'twofa', 'appeal', 'home'].includes(name);
    if (this.mfaPending && name !== 'twofa') { location.hash = '#/2fa'; return; }
    if (!this.me && !this.mfaPending && needsAuth) {
      if (name !== 'lobby' && name !== 'welcome') sessionStorage.setItem('outpost.returnTo', location.hash);
      name = 'home';
    }
    // Signed out, the homepage is the sign-in page (it shows any sign-in error too).
    if (!this.me && name === 'login') name = 'home';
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
      const btn = h('button.me-button', { type: 'button', 'aria-haspopup': 'menu', onClick: (e) => this.openMenu(e) }, avatar(this.me, 32), nameTag(this.me, { link: false }));
      right.append(btn);
    }
    mount(this.topbar,
      h('a.brand', { href: '#/home', text: this.config?.siteName || SITE_NAME, title: 'Home' }),
      this.me ? (() => {
        const nav = h('nav.nav', { 'aria-label': 'Main' },
          link('#/', 'Play', 'play', n === 'lobby'),
          this.preview ? null : link('#/friends', 'Friends', 'users', n === 'friends', this.friendRequests > 0),
          link(`#/@/${encodeURIComponent(this.me.username)}`, 'Profile', 'user', n === 'profile' && this.view?.username?.toLowerCase() === this.me.username.toLowerCase()),
          link('#/settings', 'Settings', 'sliders', n === 'settings'),
          this.preview ? null : link('#/players', 'Players', 'search', n === 'players'),
          this.preview ? null : link('#/inbox', 'Inbox', 'inbox', n === 'inbox', this.me.unreadNotices > 0),
          this.me.modLevel >= 1 ? link('#/staff', 'Staff', 'shield', n === 'staff', this.staffTotal() > 0) : null,
        );
        // Many links (staff see seven): switch to icons sooner so the name and badges keep their room.
        nav.classList.toggle('crowded', nav.children.length >= 6);
        return nav;
      })() : null,
      right,
    );
  }

  staffTotal() {
    const c = this.me?.staffCounts;
    return c ? (c.reports || 0) + (c.appeals || 0) + (c.requests || 0) : 0;
  }

  async refreshStaffCounts() {
    if (!(this.me?.modLevel >= 1)) return;
    try { this.me.staffCounts = await api('api/staff/counts'); this.renderTopbar(); } catch { /* next ping updates it */ }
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
      this.preview ? null : h('a', { href: '#/inbox', role: 'menuitem' }, icon('inbox'), `Inbox${this.me.unreadNotices ? ` (${this.me.unreadNotices})` : ''}`),
      this.me.modLevel >= 1 ? h('a', { href: '#/staff', role: 'menuitem' }, icon('shield'), `Staff${this.staffTotal() ? ` (${this.staffTotal()})` : ''}`) : null,
      this.me.mutedUntil ? h('button', { type: 'button', role: 'menuitem', onClick: () => muteAppealDialog() }, icon('mute'), 'Appeal my mute') : null,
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
